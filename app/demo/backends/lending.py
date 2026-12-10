"""Lending: applications, credit, KYC, repayment."""

from __future__ import annotations

from typing import Literal

from fastapi import HTTPException, Path, Query
from pydantic import BaseModel, Field

from app.demo.backends.common import CONFLICT, NOT_FOUND, Receipt, api, find, receipt

app = api("CrediPath Lending API", "Loan origination: applications, credit bureau, KYC and repayment. All money is in Indian rupees.",
          {"Applications": "Loan applications and decisions", "Credit": "Bureau data and affordability",
           "KYC": "Identity documents", "Repayment": "Schedules and collections"})


class Application(BaseModel):
    application_id: str = Field(examples=["APP-701"])
    applicant_name: str
    email: str
    product: str = Field(description="personal, home or auto")
    amount_inr: int = Field(description="Amount requested")
    monthly_income_inr: int
    status: str = Field(description="pending, approved, rejected or referred")


class CreditReport(BaseModel):
    application_id: str
    score: int = Field(description="Bureau score from 300 to 900")
    existing_emi_inr: int = Field(description="Instalments already being paid each month")
    defaults: int = Field(description="Number of past defaults")


class Affordability(BaseModel):
    application_id: str
    new_emi_inr: int
    emi_to_income_pct: float = Field(description="All instalments as a share of monthly income")
    within_policy: bool = Field(description="True when below 50 percent")


class KycStatus(BaseModel):
    application_id: str
    verified: list[str]
    missing: list[str]


class Instalment(BaseModel):
    months: int
    annual_rate_pct: float
    emi_inr: int
    total_payable_inr: int


class Overdue(BaseModel):
    loan_id: str
    borrower: str
    email: str
    amount_due_inr: int
    days_overdue: int


class DecisionRequest(BaseModel):
    decision: Literal["approve", "reject", "refer"] = Field(description="Outcome of underwriting")
    note: str = Field(min_length=5, description="Reasons, kept for audit")


class DocumentRequest(BaseModel):
    documents: list[str] = Field(min_length=1, description="Documents to ask for", examples=[["address proof"]])


class ReminderRequest(BaseModel):
    channel: Literal["email", "sms", "whatsapp"] = Field(description="How to contact the borrower")


APPLICATIONS = [
    Application(application_id="APP-701", applicant_name="Karan Patel", email="karan@example.com", product="personal", amount_inr=800000, monthly_income_inr=120000, status="pending"),
    Application(application_id="APP-702", applicant_name="Divya Rao", email="divya@example.com", product="auto", amount_inr=1500000, monthly_income_inr=70000, status="pending"),
    Application(application_id="APP-703", applicant_name="Imran Shaikh", email="imran@example.com", product="home", amount_inr=4500000, monthly_income_inr=210000, status="referred"),
]
REPORTS = [
    CreditReport(application_id="APP-701", score=762, existing_emi_inr=18000, defaults=0),
    CreditReport(application_id="APP-702", score=668, existing_emi_inr=22000, defaults=1),
    CreditReport(application_id="APP-703", score=731, existing_emi_inr=40000, defaults=0),
]
KYC = [
    KycStatus(application_id="APP-701", verified=["PAN", "Aadhaar", "bank statement"], missing=[]),
    KycStatus(application_id="APP-702", verified=["PAN"], missing=["address proof", "bank statement"]),
    KycStatus(application_id="APP-703", verified=["PAN", "Aadhaar"], missing=["property papers"]),
]
OVERDUE = [Overdue(loan_id="LOAN-31", borrower="Neha Joshi", email="neha@example.com", amount_due_inr=14500, days_overdue=12)]
APP_ID = Path(description="Application number", examples=["APP-701"])


def _emi(amount: int, months: int) -> int:
    rate = 0.115 / 12
    return round(amount * rate * (1 + rate) ** months / ((1 + rate) ** months - 1))


@app.get("/applications", operation_id="list_applications", tags=["Applications"], summary="List loan applications",
         response_model=list[Application], description="The underwriting queue, filtered by status or product.")
def list_applications(status: Literal["pending", "approved", "rejected", "referred"] | None = Query(None, description="Current state"),
                      product: Literal["personal", "home", "auto"] | None = Query(None, description="Loan type")):
    return [a for a in APPLICATIONS if (not status or a.status == status) and (not product or a.product == product)]


@app.get("/applications/{application_id}", operation_id="get_application", tags=["Applications"], summary="Get an application",
         response_model=Application, description="Applicant, amount, income and status.", responses=NOT_FOUND)
def get_application(application_id: str = APP_ID):
    return find(APPLICATIONS, "application_id", application_id)


@app.post("/applications/{application_id}/decision", operation_id="record_decision", tags=["Applications"],
          summary="Record a credit decision", response_model=Receipt,
          description="Final underwriting outcome. This is a regulated action and needs a human.", responses=CONFLICT)
def record_decision(body: DecisionRequest, application_id: str = APP_ID):
    application = find(APPLICATIONS, "application_id", application_id)
    if application.status in ("approved", "rejected"):
        raise HTTPException(409, f"Application is already {application.status}")
    application.status = {"approve": "approved", "reject": "rejected", "refer": "referred"}[body.decision]
    return receipt(application.status, f"{application_id} {application.status}: {body.note}")


@app.get("/credit/{application_id}/report", operation_id="get_credit_report", tags=["Credit"], summary="Pull the bureau report",
         response_model=CreditReport, description="Score, current instalments and default history.", responses=NOT_FOUND)
def get_credit_report(application_id: str = APP_ID):
    return find(REPORTS, "application_id", application_id)


@app.get("/credit/{application_id}/affordability", operation_id="check_affordability", tags=["Credit"],
         summary="Check affordability", response_model=Affordability,
         description="Adds the new instalment to existing ones and compares with income.", responses=NOT_FOUND)
def check_affordability(application_id: str = APP_ID, months: int = Query(60, ge=6, le=360, description="Loan tenure")):
    application = find(APPLICATIONS, "application_id", application_id)
    report = find(REPORTS, "application_id", application_id)
    emi = _emi(application.amount_inr, months)
    ratio = round(100 * (emi + report.existing_emi_inr) / application.monthly_income_inr, 1)
    return Affordability(application_id=application_id, new_emi_inr=emi, emi_to_income_pct=ratio, within_policy=ratio < 50)


@app.get("/kyc/{application_id}", operation_id="get_kyc_status", tags=["KYC"], summary="Check KYC documents",
         response_model=KycStatus, description="Which documents are verified and which are still missing.", responses=NOT_FOUND)
def get_kyc_status(application_id: str = APP_ID):
    return find(KYC, "application_id", application_id)


@app.post("/kyc/{application_id}/requests", operation_id="request_documents", tags=["KYC"], summary="Ask for documents",
          response_model=Receipt, description="Send a document request to the applicant.", responses=NOT_FOUND)
def request_documents(body: DocumentRequest, application_id: str = APP_ID):
    application = find(APPLICATIONS, "application_id", application_id)
    return receipt("requested", f"Asked {application.applicant_name} for {', '.join(body.documents)}")


@app.get("/repayment/schedule", operation_id="get_repayment_schedule", tags=["Repayment"], summary="Calculate an instalment",
         response_model=Instalment, description="EMI and total payable at 11.5 percent a year.")
def get_repayment_schedule(amount_inr: int = Query(gt=0, description="Loan amount"),
                           months: int = Query(48, ge=6, le=360, description="Tenure")):
    emi = _emi(amount_inr, months)
    return Instalment(months=months, annual_rate_pct=11.5, emi_inr=emi, total_payable_inr=emi * months)


@app.get("/repayment/overdue", operation_id="list_overdue_loans", tags=["Repayment"], summary="List overdue loans",
         response_model=list[Overdue], description="Loans with a missed instalment.")
def list_overdue_loans(min_days: int = Query(1, ge=1, description="At least this many days late")):
    return [o for o in OVERDUE if o.days_overdue >= min_days]


@app.post("/repayment/{loan_id}/reminders", operation_id="send_payment_reminder", tags=["Repayment"],
          summary="Send a payment reminder", response_model=Receipt, description="Remind a borrower about a missed payment.",
          responses=NOT_FOUND)
def send_payment_reminder(body: ReminderRequest, loan_id: str = Path(description="Loan number", examples=["LOAN-31"])):
    loan = find(OVERDUE, "loan_id", loan_id)
    return receipt("sent", f"{body.channel} reminder sent to {loan.borrower} for INR {loan.amount_due_inr}")

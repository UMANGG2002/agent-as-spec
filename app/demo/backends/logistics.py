"""Logistics: shipments, carriers, fleet, incidents."""

from __future__ import annotations

from typing import Literal

from fastapi import HTTPException, Path, Query
from pydantic import BaseModel, Field

from app.demo.backends.common import CONFLICT, NOT_FOUND, Receipt, api, find, receipt

app = api("FreightLine Logistics API", "Shipment tracking, carrier rates, fleet dispatch and incidents.",
          {"Shipments": "Consignments in transit", "Carriers": "Rates and rerouting",
           "Fleet": "Vehicles and drivers", "Incidents": "Problems on the road"})


class Shipment(BaseModel):
    shipment_id: str = Field(examples=["SHP-901"])
    customer: str
    contact_email: str
    origin: str
    destination: str
    status: str = Field(description="in_transit, delayed or delivered")
    priority: str = Field(description="normal or high")
    promised_date: str
    carrier: str


class Rate(BaseModel):
    carrier: str
    extra_cost_inr: int = Field(description="Cost above the current plan")
    eta: str


class Vehicle(BaseModel):
    vehicle_id: str = Field(examples=["MH15-T-902"])
    driver: str
    location: str
    capacity_kg: int
    available: bool


class Incident(BaseModel):
    incident_id: str
    shipment_id: str
    kind: str
    description: str


class RerouteRequest(BaseModel):
    carrier: str = Field(description="Carrier chosen from the rates list", examples=["AirFast"])
    extra_cost_inr: int = Field(ge=0, description="Additional cost being accepted")


class AssignRequest(BaseModel):
    shipment_id: str = Field(description="Shipment to carry", examples=["SHP-901"])
    vehicle_id: str = Field(description="Free vehicle", examples=["MH15-T-902"])


class IncidentRequest(BaseModel):
    shipment_id: str = Field(description="Affected shipment", examples=["SHP-901"])
    kind: Literal["breakdown", "weather", "damage", "customs", "other"] = Field(description="Type of problem")
    description: str = Field(min_length=5, description="What happened")


class EtaUpdate(BaseModel):
    promised_date: str = Field(description="New delivery date, YYYY-MM-DD", examples=["2026-12-13"])


SHIPMENTS = [
    Shipment(shipment_id="SHP-901", customer="MediCore Labs", contact_email="ops@medicore.example.com", origin="Pune", destination="Nagpur", status="delayed", priority="high", promised_date="2026-12-11", carrier="RoadKing"),
    Shipment(shipment_id="SHP-902", customer="HomeNest", contact_email="dock@homenest.example.com", origin="Chennai", destination="Kochi", status="in_transit", priority="normal", promised_date="2026-12-14", carrier="RoadKing"),
]
RATES = {"SHP-901": [Rate(carrier="AirFast", extra_cost_inr=7800, eta="2026-12-10 22:00"), Rate(carrier="RailLink", extra_cost_inr=3200, eta="2026-12-11 14:00")]}
VEHICLES = [Vehicle(vehicle_id="MH15-T-902", driver="Sunil", location="Nashik", capacity_kg=7000, available=True),
            Vehicle(vehicle_id="MH12-T-118", driver="Farah", location="Pune", capacity_kg=3500, available=True)]
INCIDENTS = [Incident(incident_id="INC-1", shipment_id="SHP-901", kind="breakdown", description="Vehicle broke down near Nashik")]
SHIPMENT_ID = Path(description="Shipment number", examples=["SHP-901"])


@app.get("/shipments", operation_id="list_shipments", tags=["Shipments"], summary="List shipments", response_model=list[Shipment],
         description="Filter consignments by status or priority.")
def list_shipments(status: Literal["in_transit", "delayed", "delivered"] | None = Query(None, description="Current state"),
                   priority: Literal["normal", "high"] | None = Query(None, description="Service level")):
    return [s for s in SHIPMENTS if (not status or s.status == status) and (not priority or s.priority == priority)]


@app.get("/shipments/{shipment_id}", operation_id="get_shipment", tags=["Shipments"], summary="Get a shipment",
         response_model=Shipment, description="Route, customer, carrier and promised date.", responses=NOT_FOUND)
def get_shipment(shipment_id: str = SHIPMENT_ID):
    return find(SHIPMENTS, "shipment_id", shipment_id)


@app.patch("/shipments/{shipment_id}/eta", operation_id="update_promised_date", tags=["Shipments"],
           summary="Change the promised date", response_model=Receipt, description="Update what the customer was told.", responses=NOT_FOUND)
def update_promised_date(body: EtaUpdate, shipment_id: str = SHIPMENT_ID):
    find(SHIPMENTS, "shipment_id", shipment_id).promised_date = body.promised_date
    return receipt("updated", f"{shipment_id} now promised for {body.promised_date}")


@app.get("/carriers/rates/{shipment_id}", operation_id="get_rates", tags=["Carriers"], summary="Compare alternative carriers",
         response_model=list[Rate], description="Options for moving a shipment, with extra cost and arrival.", responses=NOT_FOUND)
def get_rates(shipment_id: str = SHIPMENT_ID):
    find(SHIPMENTS, "shipment_id", shipment_id)
    return RATES.get(shipment_id, [])


@app.post("/carriers/reroute/{shipment_id}", operation_id="reroute_shipment", tags=["Carriers"], summary="Reroute a shipment",
          response_model=Receipt, description="Move to another carrier. Costs above 5,000 should be approved.", responses=CONFLICT)
def reroute_shipment(body: RerouteRequest, shipment_id: str = SHIPMENT_ID):
    shipment = find(SHIPMENTS, "shipment_id", shipment_id)
    if shipment.status == "delivered":
        raise HTTPException(409, "Already delivered")
    shipment.carrier, shipment.status = body.carrier, "in_transit"
    return receipt("rerouted", f"{shipment_id} moved to {body.carrier} for INR {body.extra_cost_inr} extra")


@app.get("/fleet/vehicles", operation_id="list_vehicles", tags=["Fleet"], summary="List free vehicles", response_model=list[Vehicle],
         description="Vehicles and drivers ready to be assigned.")
def list_vehicles(min_capacity_kg: int = Query(0, ge=0, description="Smallest load it must carry"),
                  location: str = Query("", description="City where the vehicle is")):
    return [v for v in VEHICLES if v.available and v.capacity_kg >= min_capacity_kg and location.lower() in v.location.lower()]


@app.post("/fleet/assignments", operation_id="assign_vehicle", tags=["Fleet"], summary="Assign a vehicle", response_model=Receipt,
          description="Give a shipment to a free vehicle.", responses=CONFLICT)
def assign_vehicle(body: AssignRequest):
    find(SHIPMENTS, "shipment_id", body.shipment_id)
    vehicle = find(VEHICLES, "vehicle_id", body.vehicle_id)
    if not vehicle.available:
        raise HTTPException(409, "Vehicle is already assigned")
    vehicle.available = False
    return receipt("assigned", f"{vehicle.driver} ({vehicle.vehicle_id}) assigned to {body.shipment_id}")


@app.get("/incidents", operation_id="list_incidents", tags=["Incidents"], summary="List incidents", response_model=list[Incident],
         description="Problems reported against shipments.")
def list_incidents(shipment_id: str = Query("", description="Only this shipment")):
    return [i for i in INCIDENTS if not shipment_id or i.shipment_id == shipment_id]


@app.post("/incidents", operation_id="report_incident", tags=["Incidents"], summary="Report an incident", response_model=Receipt,
          description="Log a problem against a shipment.", responses=NOT_FOUND)
def report_incident(body: IncidentRequest):
    find(SHIPMENTS, "shipment_id", body.shipment_id)
    INCIDENTS.append(Incident(incident_id=f"INC-{len(INCIDENTS) + 1}", **body.model_dump()))
    return receipt("logged", f"Incident INC-{len(INCIDENTS)} logged for {body.shipment_id}")

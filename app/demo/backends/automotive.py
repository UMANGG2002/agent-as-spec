"""Car marketplace: inventory, customers, test drives, finance."""

from __future__ import annotations

from typing import Literal

from fastapi import HTTPException, Path, Query
from pydantic import BaseModel, Field

from app.demo.backends.common import CONFLICT, NOT_FOUND, Receipt, api, find, receipt

app = api("DriveHub Car Marketplace API", "Inventory, buyers, test drives and car finance for a used and new car marketplace. All money is in Indian rupees. Sample data for demos.",
          {"Inventory": "Cars available for sale", "Customers": "Buyer profiles and trade-ins",
           "Test drives": "Bookings", "Finance": "Loans, insurance and offers"})


class Car(BaseModel):
    car_id: str = Field(description="Stock id", examples=["CAR-101"])
    make: str = Field(description="Manufacturer", examples=["Tata"])
    model: str = Field(description="Model and variant", examples=["Nexon Creative"])
    body_type: str = Field(description="hatchback, sedan or suv")
    fuel: str = Field(description="petrol, diesel, cng or electric")
    year: int = Field(description="Year of manufacture")
    price_inr: int = Field(description="Asking price in rupees (ex-showroom for new cars)")
    km_driven: int = Field(description="Odometer reading; 0 for new cars")
    available: bool = Field(description="False once reserved")
    transmission: str = Field("manual", description="manual or automatic")
    city: str = Field("Pune", description="Where the car is parked")
    showroom_id: str = Field("SR-PUN-1", description="Showroom holding the car")
    mileage_kmpl: float = Field(0, description="Claimed fuel economy, km per litre (km per kg for CNG, range km for EVs)")
    boot_litres: int = Field(0, description="Boot space in litres")
    airbags: int = Field(2, description="Number of airbags")
    owners: int = Field(0, description="Previous owners; 0 for new cars")


class Customer(BaseModel):
    customer_id: str = Field(description="Buyer id", examples=["CUS-1"])
    name: str
    city: str
    email: str
    budget_inr: int = Field(description="Maximum the buyer wants to spend")
    preferred_body_type: str
    trade_in_registration: str = Field(description="Registration of the car to exchange, empty if none")
    monthly_income_inr: int = Field(0, description="Declared monthly take-home income")
    credit_score: int = Field(0, description="Last bureau score on file, 0 if unknown")


class TradeIn(BaseModel):
    registration: str
    model: str
    estimated_value_inr: int = Field(description="What the marketplace would pay")
    condition: str


class TestDrive(BaseModel):
    booking_id: str
    car_id: str
    customer_id: str
    slot: str = Field(description="Date and time of the drive", examples=["2026-12-12T11:00"])
    status: str


class EmiQuote(BaseModel):
    loan_amount_inr: int
    months: int
    annual_rate_pct: float
    emi_inr: int = Field(description="Monthly instalment")


class InsuranceQuote(BaseModel):
    car_id: str
    premium_inr: int = Field(description="Yearly premium")
    cover: str


class TestDriveRequest(BaseModel):
    car_id: str = Field(description="Car to drive", examples=["CAR-101"])
    customer_id: str = Field(description="Buyer", examples=["CUS-1"])
    slot: str = Field(description="Preferred date and time, ISO 8601", examples=["2026-12-12T11:00"])


class OfferRequest(BaseModel):
    car_id: str = Field(description="Car being offered", examples=["CAR-101"])
    customer_id: str = Field(description="Buyer receiving the offer", examples=["CUS-1"])
    discount_inr: int = Field(ge=0, le=50000, description="Discount off the asking price, at most 50,000")
    valid_days: int = Field(7, ge=1, le=30, description="Days the offer stays open")


class ReserveRequest(BaseModel):
    customer_id: str = Field(description="Buyer paying the deposit", examples=["CUS-1"])
    deposit_inr: int = Field(ge=5000, description="Refundable booking deposit, minimum 5,000")


def _car(i, make, model, body, fuel, year, price, km, trans, city, kmpl, boot, bags, owners=0):
    shop = {"Pune": "SR-PUN-1", "Mumbai": "SR-MUM-1", "Bengaluru": "SR-BLR-1", "Delhi": "SR-DEL-1"}[city]
    return Car(car_id=f"CAR-{i}", make=make, model=model, body_type=body, fuel=fuel, year=year, price_inr=price,
               km_driven=km, available=True, transmission=trans, city=city, showroom_id=shop, mileage_kmpl=kmpl,
               boot_litres=boot, airbags=bags, owners=owners)


# Sample stock for demos (illustrative prices and specs, not real offers).
CARS = [
    _car(101, "Tata", "Nexon Creative", "suv", "petrol", 2025, 1240000, 0, "manual", "Pune", 17.4, 382, 6),
    _car(102, "Hyundai", "Creta SX", "suv", "diesel", 2024, 1465000, 18000, "automatic", "Pune", 19.1, 433, 6, 1),
    _car(103, "Maruti", "Swift ZXi", "hatchback", "petrol", 2025, 845000, 0, "manual", "Mumbai", 24.8, 265, 6),
    _car(104, "Honda", "City V", "sedan", "petrol", 2023, 1090000, 31000, "manual", "Pune", 17.8, 506, 6, 1),
    _car(105, "MG", "ZS EV", "suv", "electric", 2024, 1890000, 12000, "automatic", "Bengaluru", 461, 448, 6, 1),
    _car(106, "Hyundai", "Verna SX IVT", "sedan", "petrol", 2024, 1180000, 9000, "automatic", "Pune", 19.6, 528, 6, 1),
    _car(107, "Maruti", "Ciaz Alpha AT", "sedan", "petrol", 2023, 960000, 22000, "automatic", "Mumbai", 20.0, 510, 2, 1),
    _car(108, "Skoda", "Slavia Ambition 1.0 TSI", "sedan", "petrol", 2025, 1150000, 0, "manual", "Pune", 19.5, 521, 6),
    _car(109, "Honda", "Amaze VX CVT", "sedan", "petrol", 2025, 940000, 0, "automatic", "Mumbai", 19.5, 416, 6),
    _car(110, "Maruti", "Dzire ZXi CNG", "sedan", "cng", 2025, 890000, 0, "manual", "Pune", 33.7, 382, 6),
    _car(111, "Tata", "Tigor EV XZ+", "sedan", "electric", 2024, 1120000, 12400, "automatic", "Bengaluru", 315, 316, 2, 1),
    _car(112, "Volkswagen", "Virtus GT 1.5 DSG", "sedan", "petrol", 2024, 1590000, 8000, "automatic", "Pune", 18.7, 521, 6, 1),
    _car(113, "Hyundai", "Aura SX", "sedan", "petrol", 2025, 810000, 0, "manual", "Mumbai", 20.5, 402, 6),
    _car(114, "Kia", "Sonet HTK+", "suv", "petrol", 2024, 990000, 14000, "manual", "Pune", 18.4, 385, 6, 1),
    _car(115, "Honda", "City ZX CVT", "sedan", "petrol", 2022, 1050000, 42000, "automatic", "Bengaluru", 18.4, 506, 6, 1),
    _car(116, "Hyundai", "Verna SX Turbo DCT", "sedan", "petrol", 2025, 1620000, 0, "automatic", "Mumbai", 20.6, 528, 6),
    _car(117, "Skoda", "Slavia Style 1.5 DSG", "sedan", "petrol", 2023, 1390000, 26000, "automatic", "Delhi", 19.4, 521, 6, 1),
    _car(118, "Maruti", "Dzire VXi AGS", "sedan", "petrol", 2024, 740000, 11000, "automatic", "Delhi", 25.7, 382, 6, 1),
    _car(119, "Honda", "Amaze S", "sedan", "petrol", 2022, 610000, 38000, "manual", "Pune", 18.6, 420, 2, 2),
    _car(120, "Toyota", "Camry Hybrid", "sedan", "petrol", 2023, 3650000, 21000, "automatic", "Mumbai", 19.1, 524, 9, 1),
    _car(121, "Maruti", "Brezza ZXi", "suv", "petrol", 2024, 1150000, 9000, "manual", "Delhi", 19.8, 328, 6, 1),
    _car(122, "Mahindra", "XUV 3XO AX5", "suv", "petrol", 2025, 1120000, 0, "manual", "Pune", 18.9, 364, 6),
    _car(123, "Mahindra", "XUV700 AX5", "suv", "diesel", 2023, 1780000, 34000, "manual", "Bengaluru", 16.5, 240, 6, 1),
    _car(124, "Hyundai", "Venue SX", "suv", "petrol", 2023, 920000, 27000, "manual", "Mumbai", 18.2, 350, 6, 1),
    _car(125, "Kia", "Seltos HTX IVT", "suv", "petrol", 2024, 1690000, 12000, "automatic", "Mumbai", 17.7, 433, 6, 1),
    _car(126, "Toyota", "Urban Cruiser Hyryder G", "suv", "petrol", 2024, 1590000, 15000, "automatic", "Pune", 27.9, 373, 6, 1),
    _car(127, "Tata", "Punch Adventure", "suv", "cng", 2025, 790000, 0, "manual", "Pune", 26.9, 210, 2),
    _car(128, "Tata", "Nexon EV Empowered", "suv", "electric", 2024, 1450000, 9800, "automatic", "Pune", 465, 350, 6, 1),
    _car(129, "Maruti", "Grand Vitara Zeta", "suv", "petrol", 2023, 1290000, 29000, "manual", "Delhi", 21.1, 373, 6, 1),
    _car(130, "Mahindra", "Thar LX 4x4", "suv", "diesel", 2024, 1590000, 7000, "manual", "Bengaluru", 15.2, 0, 2, 1),
    _car(131, "Maruti", "Baleno Zeta AGS", "hatchback", "petrol", 2024, 780000, 8000, "automatic", "Pune", 22.9, 318, 6, 1),
    _car(132, "Hyundai", "i20 Asta", "hatchback", "petrol", 2023, 760000, 24000, "manual", "Bengaluru", 20.3, 311, 6, 1),
    _car(133, "Tata", "Tiago EV XZ+", "hatchback", "electric", 2024, 860000, 6000, "automatic", "Mumbai", 250, 240, 2, 1),
    _car(134, "Maruti", "WagonR VXi CNG", "hatchback", "cng", 2025, 640000, 0, "manual", "Delhi", 34.1, 341, 2),
    _car(135, "Tata", "Altroz XZ+", "hatchback", "diesel", 2022, 690000, 46000, "manual", "Pune", 23.6, 345, 2, 1),
    _car(136, "Renault", "Kwid RXT", "hatchback", "petrol", 2023, 420000, 18000, "manual", "Mumbai", 21.7, 279, 2, 1),
    _car(137, "Toyota", "Innova Hycross VX", "suv", "petrol", 2024, 2690000, 14000, "automatic", "Pune", 23.2, 300, 6, 1),
    _car(138, "Kia", "Carens Prestige", "suv", "petrol", 2023, 1190000, 31000, "manual", "Delhi", 15.7, 216, 6, 1),
    _car(139, "Hyundai", "Exter SX CNG", "suv", "cng", 2025, 860000, 0, "manual", "Bengaluru", 27.1, 391, 6),
    _car(140, "MG", "Windsor EV Exclusive", "suv", "electric", 2025, 1450000, 0, "automatic", "Bengaluru", 331, 604, 6),
]
SHOWROOMS = [
    {"showroom_id": "SR-PUN-1", "name": "DriveHub Baner", "city": "Pune", "address": "Baner Road, Pune 411045",
     "open": "10:00-20:00", "home_test_drive": True},
    {"showroom_id": "SR-MUM-1", "name": "DriveHub Andheri", "city": "Mumbai", "address": "Link Road, Andheri West",
     "open": "10:00-21:00", "home_test_drive": True},
    {"showroom_id": "SR-BLR-1", "name": "DriveHub Koramangala", "city": "Bengaluru", "address": "80 Feet Road, Koramangala",
     "open": "10:00-20:00", "home_test_drive": False},
    {"showroom_id": "SR-DEL-1", "name": "DriveHub Saket", "city": "Delhi", "address": "Press Enclave Road, Saket",
     "open": "10:00-20:00", "home_test_drive": True},
]
# Partner lenders (sample terms; DriveHub's knowledge base explains who suits whom).
LENDERS = [
    {"lender": "Sahyog Bank", "new_rate": 8.85, "used_rate": 11.9, "min_score": 725, "best_rate_score": 750,
     "penalty_pct": 0.75, "ltv_new": 0.85, "ltv_used": 0.75, "fee_inr": 0, "fee_pct": 0.5, "max_months": 84,
     "approval": "2 working days", "cities": ["Pune", "Mumbai", "Bengaluru"]},
    {"lender": "DriveHub Finance", "new_rate": 9.25, "used_rate": 11.5, "min_score": 700, "best_rate_score": 700,
     "penalty_pct": 0.0, "ltv_new": 0.9, "ltv_used": 0.8, "fee_inr": 4999, "fee_pct": 0, "max_months": 84,
     "approval": "same day at the showroom", "cities": ["Pune", "Mumbai", "Bengaluru"]},
    {"lender": "CrediPath", "new_rate": 9.9, "used_rate": 12.25, "min_score": 680, "best_rate_score": 680,
     "penalty_pct": 0.0, "ltv_new": 0.9, "ltv_used": 0.8, "fee_inr": 2999, "fee_pct": 0, "max_months": 72,
     "approval": "same day, fully online", "cities": ["Pune", "Mumbai", "Bengaluru", "Delhi"]},
    {"lender": "Prime Auto Credit", "new_rate": 11.75, "used_rate": 13.5, "min_score": 650, "best_rate_score": 650,
     "penalty_pct": 0.0, "ltv_new": 0.95, "ltv_used": 0.85, "fee_inr": 0, "fee_pct": 1.0, "max_months": 60,
     "approval": "3 working days", "cities": ["Pune", "Mumbai"]},
]
# Road tax on new cars, by state (sample slabs for the demo).
ROAD_TAX = {"Maharashtra": {"petrol": (0.11, 0.12), "diesel": (0.13, 0.14), "cng": (0.07, 0.08), "electric": (0.0, 0.0)},
            "Karnataka": {"petrol": (0.13, 0.18), "diesel": (0.13, 0.18), "cng": (0.13, 0.18), "electric": (0.0, 0.0)},
            "Delhi": {"petrol": (0.07, 0.10), "diesel": (0.0875, 0.125), "cng": (0.07, 0.10), "electric": (0.0, 0.0)}}
STATE_OF = {"Pune": "Maharashtra", "Mumbai": "Maharashtra", "Bengaluru": "Karnataka", "Bangalore": "Karnataka",
            "Delhi": "Delhi"}


def _emi(principal: float, annual_pct: float, months: int) -> int:
    rate = annual_pct / 1200
    return round(principal * rate * (1 + rate) ** months / ((1 + rate) ** months - 1)) if principal > 0 else 0


CUSTOMERS = [
    Customer(customer_id="CUS-1", name="Arjun Nair", city="Pune", email="arjun@example.com", budget_inr=1500000, preferred_body_type="suv", trade_in_registration="MH12AB4321", monthly_income_inr=165000, credit_score=781),
    Customer(customer_id="CUS-2", name="Meera Das", city="Mumbai", email="meera@example.com", budget_inr=900000, preferred_body_type="hatchback", trade_in_registration="", monthly_income_inr=72000, credit_score=735),
    Customer(customer_id="CUS-3", name="Karan Malhotra", city="Pune", email="karan@example.com", budget_inr=1200000, preferred_body_type="sedan", trade_in_registration="", monthly_income_inr=110000, credit_score=762),
    Customer(customer_id="CUS-4", name="Sneha Kulkarni", city="Bengaluru", email="sneha@example.com", budget_inr=1500000, preferred_body_type="suv", trade_in_registration="KA03MN7788", monthly_income_inr=140000, credit_score=706),
    Customer(customer_id="CUS-5", name="Rohit Verma", city="Delhi", email="rohit@example.com", budget_inr=800000, preferred_body_type="hatchback", trade_in_registration="", monthly_income_inr=55000, credit_score=688),
    Customer(customer_id="CUS-6", name="Fatima Shaikh", city="Mumbai", email="fatima@example.com", budget_inr=1700000, preferred_body_type="suv", trade_in_registration="MH02CD1122", monthly_income_inr=210000, credit_score=802),
    Customer(customer_id="CUS-7", name="Vikas Reddy", city="Bengaluru", email="vikas@example.com", budget_inr=1100000, preferred_body_type="sedan", trade_in_registration="", monthly_income_inr=95000, credit_score=644),
    Customer(customer_id="CUS-8", name="Ananya Joshi", city="Pune", email="ananya.j@example.com", budget_inr=1000000, preferred_body_type="sedan", trade_in_registration="MH14EF9090", monthly_income_inr=88000, credit_score=749),
]
TRADE_INS = [TradeIn(registration="MH12AB4321", model="Hyundai i20 2019", estimated_value_inr=410000, condition="good"),
             TradeIn(registration="KA03MN7788", model="Maruti Swift 2018", estimated_value_inr=345000, condition="good"),
             TradeIn(registration="MH02CD1122", model="Honda City 2017", estimated_value_inr=455000, condition="fair"),
             TradeIn(registration="MH14EF9090", model="Hyundai Grand i10 2020", estimated_value_inr=380000, condition="excellent")]
DRIVES = [TestDrive(booking_id="TD-1", car_id="CAR-103", customer_id="CUS-2", slot="2026-12-11T16:00", status="confirmed"),
          TestDrive(booking_id="TD-2", car_id="CAR-125", customer_id="CUS-6", slot="2026-12-13T12:00", status="confirmed")]


@app.get("/cars", operation_id="search_cars", tags=["Inventory"], summary="Search cars in stock", response_model=list[Car],
         description="Return available cars matching every filter given. Prices are asking/ex-showroom; use "
                     "get_on_road_price for what the buyer actually pays.")
def search_cars(max_price_inr: int | None = Query(None, ge=0, description="Highest asking price in rupees", examples=[1200000]),
                body_type: Literal["hatchback", "sedan", "suv"] | None = Query(None, description="Body style"),
                fuel: Literal["petrol", "diesel", "cng", "electric"] | None = Query(None, description="Fuel type"),
                transmission: Literal["manual", "automatic"] | None = Query(None, description="Gearbox"),
                city: str | None = Query(None, description="Only cars parked in this city", examples=["Pune"]),
                max_km: int | None = Query(None, ge=0, description="Highest odometer reading"),
                sort: Literal["price_desc", "price_asc", "mileage", "newest"] = Query("price_desc", description="Order of results"),
                limit: int = Query(12, ge=1, le=50, description="Most results to return")):
    rows = [c for c in CARS if c.available and (max_price_inr is None or c.price_inr <= max_price_inr)
            and (not body_type or c.body_type == body_type) and (not fuel or c.fuel == fuel)
            and (not transmission or c.transmission == transmission)
            and (not city or c.city.lower() == city.lower()) and (max_km is None or c.km_driven <= max_km)]
    key = {"price_desc": lambda c: -c.price_inr, "price_asc": lambda c: c.price_inr,
           "mileage": lambda c: -c.mileage_kmpl, "newest": lambda c: (-c.year, c.km_driven)}[sort]
    return sorted(rows, key=key)[:limit]


@app.get("/cars/compare", operation_id="compare_cars", tags=["Inventory"], summary="Compare cars side by side",
         description="Specs, price, running cost and age of up to 4 cars, so a buyer can choose.", responses=NOT_FOUND)
def compare_cars(car_ids: str = Query(description="Comma-separated stock ids, 2 to 4", examples=["CAR-104,CAR-106"])):
    ids = [x.strip() for x in car_ids.split(",") if x.strip()][:4]
    cars = [find(CARS, "car_id", i) for i in ids]
    return {"cars": [{**c.model_dump(), "price_lakh": round(c.price_inr / 1e5, 2),
                      "age_years": max(0, 2026 - c.year)} for c in cars],
            "cheapest": min(cars, key=lambda c: c.price_inr).car_id,
            "most_economical": max(cars, key=lambda c: c.mileage_kmpl).car_id,
            "biggest_boot": max(cars, key=lambda c: c.boot_litres).car_id}


@app.get("/cars/{car_id}/on-road-price", operation_id="get_on_road_price", tags=["Finance"],
         summary="On-road price in a city", responses=NOT_FOUND,
         description="What the buyer pays to drive away: asking price plus road tax or RC transfer, first-year "
                     "insurance and fees, for the buyer's city. Use this, not the asking price, for loans.")
def get_on_road_price(car_id: str = Path(description="Stock id", examples=["CAR-106"]),
                      city: str = Query("Pune", description="Buyer's city (registration state)", examples=["Pune"])):
    car = find(CARS, "car_id", car_id)
    state = STATE_OF.get(city.title(), "Maharashtra")
    if car.km_driven == 0:
        low, high = ROAD_TAX[state][car.fuel]
        tax = round(car.price_inr * (low if car.price_inr <= 1000000 else high))
        registration, label = 600 + 1500, "road tax"
        insurance = round(car.price_inr * 0.032)
    else:
        tax, registration, label = 0, 4500, "RC transfer (road tax already paid)"
        insurance = round(car.price_inr * 0.024)
    fees = {"handling_and_fastag": 3500, "registration": registration}
    total = car.price_inr + tax + insurance + sum(fees.values())
    return {"car_id": car.car_id, "model": f"{car.make} {car.model}", "city": city.title(), "state": state,
            "asking_price_inr": car.price_inr, "road_tax_inr": tax, "road_tax_note": label,
            "insurance_first_year_inr": insurance, "fees_inr": fees, "on_road_price_inr": total,
            "on_road_lakh": round(total / 1e5, 2)}


@app.get("/showrooms", operation_id="list_showrooms", tags=["Test drives"], summary="Showrooms and test-drive options",
         description="DriveHub showrooms, opening hours and whether home test drives are offered.")
def list_showrooms(city: str | None = Query(None, description="Only this city", examples=["Pune"])):
    return [s for s in SHOWROOMS if not city or s["city"].lower() == city.lower()]


@app.get("/cars/{car_id}", operation_id="get_car", tags=["Inventory"], summary="Get one car", response_model=Car,
         description="Full details of a car, including whether it is still available.", responses=NOT_FOUND)
def get_car(car_id: str = Path(description="Stock id", examples=["CAR-101"])):
    return find(CARS, "car_id", car_id)


@app.post("/cars/{car_id}/reserve", operation_id="reserve_car", tags=["Inventory"], summary="Reserve a car with a deposit",
          response_model=Receipt, description="Take a refundable deposit and remove the car from search results.", responses=CONFLICT)
def reserve_car(body: ReserveRequest, car_id: str = Path(description="Stock id", examples=["CAR-101"])):
    car = find(CARS, "car_id", car_id)
    if not car.available:
        raise HTTPException(409, "This car is already reserved")
    find(CUSTOMERS, "customer_id", body.customer_id)
    car.available = False
    return receipt("reserved", f"{car.make} {car.model} ({car.car_id}) reserved for {body.customer_id} with a refundable "
                               f"deposit of INR {body.deposit_inr:,}; held for 7 days")


@app.get("/customers", operation_id="search_customers", tags=["Customers"], summary="Find buyers", response_model=list[Customer],
         description="Search buyers by part of their name. Omit the name to list everyone.")
def search_customers(name: str = Query("", description="Part of the buyer's name", examples=["Arjun"]),
                     city: str = Query("", description="Only buyers in this city")):
    return [c for c in CUSTOMERS if name.lower() in c.name.lower() and (not city or c.city.lower() == city.lower())]


@app.get("/customers/{customer_id}", operation_id="get_customer", tags=["Customers"], summary="Get a buyer profile",
         response_model=Customer, description="Budget, preferences and trade-in details.", responses=NOT_FOUND)
def get_customer(customer_id: str = Path(description="Buyer id", examples=["CUS-1"])):
    return find(CUSTOMERS, "customer_id", customer_id)


@app.get("/trade-ins/{registration}", operation_id="value_trade_in", tags=["Customers"], summary="Value an old car",
         response_model=TradeIn, description="Estimate what the marketplace would pay for the buyer's current car.", responses=NOT_FOUND)
def value_trade_in(registration: str = Path(description="Vehicle registration number", examples=["MH12AB4321"])):
    return find(TRADE_INS, "registration", registration)


@app.get("/test-drives", operation_id="list_test_drives", tags=["Test drives"], summary="List test drives",
         response_model=list[TestDrive], description="All bookings, optionally for one buyer.")
def list_test_drives(customer_id: str = Query("", description="Only this buyer's bookings")):
    return [d for d in DRIVES if not customer_id or d.customer_id == customer_id]


@app.post("/test-drives", operation_id="book_test_drive", tags=["Test drives"], summary="Book a test drive",
          response_model=Receipt, description="Book a slot for a buyer to drive an available car.", responses=CONFLICT)
def book_test_drive(body: TestDriveRequest):
    car = find(CARS, "car_id", body.car_id)
    find(CUSTOMERS, "customer_id", body.customer_id)
    if not car.available:
        raise HTTPException(409, "This car is reserved")
    DRIVES.append(TestDrive(booking_id=f"TD-{len(DRIVES) + 1}", status="confirmed", **body.model_dump()))
    shop = next((x for x in SHOWROOMS if x["showroom_id"] == car.showroom_id), None)
    where = f" at {shop['name']}, {shop['address']}" if shop else ""
    return receipt("confirmed", f"Test drive TD-{len(DRIVES)} of the {car.make} {car.model} booked for {body.slot}{where}")


@app.get("/finance/emi", operation_id="quote_emi", tags=["Finance"], summary="Quote a monthly instalment", response_model=EmiQuote,
         description="Car loan EMI. Rate defaults to 9.5 percent a year; pass a lender's rate from get_finance_options. "
                     "A trade-in value can be passed as the down payment.")
def quote_emi(price_inr: int = Query(gt=0, description="Price of the car (use the on-road price)"),
              down_payment_inr: int = Query(0, ge=0, description="Cash or trade-in paid up front"),
              months: int = Query(60, ge=6, le=84, description="Loan tenure"),
              annual_rate_pct: float = Query(9.5, gt=0, le=30, description="Yearly interest rate")):
    principal = max(price_inr - down_payment_inr, 0)
    return EmiQuote(loan_amount_inr=principal, months=months, annual_rate_pct=annual_rate_pct,
                    emi_inr=_emi(principal, annual_rate_pct, months))


@app.get("/finance/options", operation_id="get_finance_options", tags=["Finance"], summary="Compare car loan offers",
         description="Live offers from DriveHub's partner lenders for one car price: rate for the buyer's credit "
                     "score, how much each will lend, fees, EMI and approval time. Ineligible lenders are listed "
                     "with the reason.")
def get_finance_options(price_inr: int = Query(gt=0, description="On-road price of the car", examples=[1320000]),
                        city: str = Query("Pune", description="Buyer's city"),
                        credit_score: int = Query(0, ge=0, le=900, description="Bureau score; 0 if unknown"),
                        used_car: bool = Query(False, description="True for a pre-owned car"),
                        months: int = Query(60, ge=12, le=84, description="Tenure to price the EMI at")):
    offers = []
    for l in LENDERS:
        reasons = []
        if city.title() not in l["cities"]:
            reasons.append(f"does not lend in {city.title()}")
        if credit_score and credit_score < l["min_score"]:
            reasons.append(f"needs a credit score of {l['min_score']}+")
        rate = l["used_rate"] if used_car else l["new_rate"]
        if credit_score and credit_score < l["best_rate_score"]:
            rate = round(rate + l["penalty_pct"], 2)
        ltv = l["ltv_used"] if used_car else l["ltv_new"]
        loan = round(price_inr * ltv)
        tenure = min(months, l["max_months"])
        offers.append({"lender": l["lender"], "eligible": not reasons, "why_not": "; ".join(reasons),
                       "annual_rate_pct": rate, "max_loan_inr": loan, "min_down_payment_inr": price_inr - loan,
                       "months": tenure, "emi_inr": _emi(loan, rate, tenure),
                       "processing_fee_inr": l["fee_inr"] + round(loan * l["fee_pct"] / 100),
                       "approval_time": l["approval"]})
    offers.sort(key=lambda o: (not o["eligible"], o["annual_rate_pct"]))
    best = next((o for o in offers if o["eligible"]), None)
    return {"price_inr": price_inr, "credit_score": credit_score or None, "used_car": used_car,
            "best_rate": best, "offers": offers}


@app.get("/finance/eligibility", operation_id="check_loan_eligibility", tags=["Finance"],
         summary="How much a buyer can borrow",
         description="Maximum EMI and loan from income, existing EMIs and credit score (all EMIs together may "
                     "use at most 50 percent of monthly income).")
def check_loan_eligibility(monthly_income_inr: int = Query(gt=0, description="Take-home income per month", examples=[110000]),
                           existing_emi_inr: int = Query(0, ge=0, description="EMIs already being paid"),
                           credit_score: int = Query(0, ge=0, le=900, description="Bureau score; 0 if unknown"),
                           months: int = Query(60, ge=12, le=84, description="Tenure"),
                           annual_rate_pct: float = Query(9.5, gt=0, le=30, description="Expected rate")):
    max_emi = max(0, monthly_income_inr // 2 - existing_emi_inr)
    rate = annual_rate_pct / 1200
    max_loan = round(max_emi * ((1 + rate) ** months - 1) / (rate * (1 + rate) ** months)) if max_emi else 0
    band = ("unknown" if not credit_score else "excellent" if credit_score >= 750 else "good" if credit_score >= 700
            else "fair" if credit_score >= 650 else "poor")
    return {"max_emi_inr": max_emi, "max_loan_inr": max_loan, "months": months, "annual_rate_pct": annual_rate_pct,
            "credit_band": band, "foir_limit_pct": 50,
            "note": "Below 650 most partners decline; 650-699 only Prime Auto Credit and CrediPath." if band in ("fair", "poor") else ""}


@app.get("/finance/insurance", operation_id="get_insurance_quote", tags=["Finance"], summary="Quote car insurance",
         response_model=InsuranceQuote, description="Yearly comprehensive premium for a car in stock.", responses=NOT_FOUND)
def get_insurance_quote(car_id: str = Query(description="Car to insure", examples=["CAR-101"])):
    car = find(CARS, "car_id", car_id)
    return InsuranceQuote(car_id=car_id, premium_inr=round(car.price_inr * (0.032 if car.km_driven == 0 else 0.024)),
                          cover="comprehensive")


@app.post("/finance/offers", operation_id="create_offer", tags=["Finance"], summary="Send a discounted offer",
          response_model=Receipt, description="Create a price offer. Discounts above 20,000 should be approved by a manager.", responses=NOT_FOUND)
def create_offer(body: OfferRequest):
    car = find(CARS, "car_id", body.car_id)
    find(CUSTOMERS, "customer_id", body.customer_id)
    return receipt("offered", f"{car.model} offered at INR {car.price_inr - body.discount_inr} for {body.valid_days} days")

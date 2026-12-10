"""E-commerce: orders, products, customers, support."""

from __future__ import annotations

from typing import Literal

from fastapi import HTTPException, Path, Query
from pydantic import BaseModel, Field

from app.demo.backends.common import CONFLICT, NOT_FOUND, Receipt, api, find, receipt

app = api("CartNest E-commerce API", "Orders, catalogue, shoppers and support desk for an online store. All money is in Indian rupees.",
          {"Orders": "Order lookup and changes", "Products": "Catalogue and stock",
           "Customers": "Shopper profiles and rewards", "Support": "Tickets and refunds"})


class Order(BaseModel):
    order_id: str = Field(description="Order number", examples=["ORD-5001"])
    customer_id: str
    product_id: str
    quantity: int
    total_inr: int = Field(description="Amount paid")
    status: str = Field(description="placed, shipped, delivered or cancelled")
    delivery_address: str


class Tracking(BaseModel):
    order_id: str
    carrier: str
    location: str = Field(description="Last scanned location")
    eta: str


class Product(BaseModel):
    product_id: str = Field(examples=["PRD-1"])
    name: str
    category: str
    price_inr: int
    stock_units: int = Field(description="Units available to ship")


class Shopper(BaseModel):
    customer_id: str = Field(examples=["SHP-1"])
    name: str
    email: str
    tier: str = Field(description="regular, silver or gold")
    lifetime_value_inr: int


class Ticket(BaseModel):
    ticket_id: str
    customer_id: str
    subject: str
    priority: str
    status: str


class CancelRequest(BaseModel):
    reason: str = Field(description="Why the order is being cancelled", examples=["ordered by mistake"])


class AddressChange(BaseModel):
    delivery_address: str = Field(min_length=10, description="Full new postal address")


class RefundRequest(BaseModel):
    order_id: str = Field(description="Order to refund", examples=["ORD-5001"])
    amount_inr: int = Field(gt=0, description="Amount to return; cannot exceed the order total")
    reason: str = Field(description="Reason recorded for audit", examples=["damaged on arrival"])


class VoucherRequest(BaseModel):
    amount_inr: int = Field(gt=0, le=2000, description="Voucher value, at most 2,000")
    reason: str = Field(description="Why the voucher is given")


class TicketRequest(BaseModel):
    customer_id: str = Field(description="Shopper raising the issue", examples=["SHP-1"])
    subject: str = Field(description="Short description of the problem")
    priority: Literal["low", "normal", "high"] = Field("normal", description="How urgent it is")


ORDERS = [
    Order(order_id="ORD-5001", customer_id="SHP-1", product_id="PRD-1", quantity=1, total_inr=5499, status="delivered", delivery_address="14 Lake Road, Bengaluru 560001"),
    Order(order_id="ORD-5002", customer_id="SHP-1", product_id="PRD-2", quantity=2, total_inr=2598, status="shipped", delivery_address="14 Lake Road, Bengaluru 560001"),
    Order(order_id="ORD-5003", customer_id="SHP-2", product_id="PRD-3", quantity=1, total_inr=18999, status="placed", delivery_address="7 Park Street, Kolkata 700016"),
]
TRACKING = [
    Tracking(order_id="ORD-5001", carrier="BlueDart", location="Delivered at door", eta="delivered"),
    Tracking(order_id="ORD-5002", carrier="Delhivery", location="Hosur hub", eta="2026-12-12"),
]
PRODUCTS = [
    Product(product_id="PRD-1", name="Air fryer 5L", category="kitchen", price_inr=5499, stock_units=14),
    Product(product_id="PRD-2", name="Cotton bedsheet set", category="home", price_inr=1299, stock_units=220),
    Product(product_id="PRD-3", name="Robot vacuum", category="appliances", price_inr=18999, stock_units=0),
]
SHOPPERS = [
    Shopper(customer_id="SHP-1", name="Sana Khan", email="sana@example.com", tier="gold", lifetime_value_inr=84000),
    Shopper(customer_id="SHP-2", name="Rohit Sen", email="rohit@example.com", tier="regular", lifetime_value_inr=18999),
]
TICKETS: list[Ticket] = []
ORDER_ID = Path(description="Order number", examples=["ORD-5001"])


@app.get("/orders", operation_id="list_orders", tags=["Orders"], summary="List orders", response_model=list[Order],
         description="Orders filtered by shopper and/or status.")
def list_orders(customer_id: str = Query("", description="Only this shopper's orders"),
                status: Literal["placed", "shipped", "delivered", "cancelled"] | None = Query(None, description="Order state")):
    return [o for o in ORDERS if (not customer_id or o.customer_id == customer_id) and (not status or o.status == status)]


@app.get("/orders/{order_id}", operation_id="get_order", tags=["Orders"], summary="Get an order", response_model=Order,
         description="Items, amount, status and address of one order.", responses=NOT_FOUND)
def get_order(order_id: str = ORDER_ID):
    return find(ORDERS, "order_id", order_id)


@app.get("/orders/{order_id}/tracking", operation_id="track_order", tags=["Orders"], summary="Track a shipment",
         response_model=Tracking, description="Carrier, last location and expected delivery date.", responses=NOT_FOUND)
def track_order(order_id: str = ORDER_ID):
    return find(TRACKING, "order_id", order_id)


@app.post("/orders/{order_id}/cancel", operation_id="cancel_order", tags=["Orders"], summary="Cancel an order",
          response_model=Receipt, description="Only orders that have not shipped can be cancelled.", responses=CONFLICT)
def cancel_order(body: CancelRequest, order_id: str = ORDER_ID):
    order = find(ORDERS, "order_id", order_id)
    if order.status != "placed":
        raise HTTPException(409, f"Order is already {order.status} and cannot be cancelled")
    order.status = "cancelled"
    return receipt("cancelled", f"{order_id} cancelled: {body.reason}")


@app.patch("/orders/{order_id}/address", operation_id="change_delivery_address", tags=["Orders"], summary="Change the delivery address",
           response_model=Receipt, description="Allowed until the order ships.", responses=CONFLICT)
def change_delivery_address(body: AddressChange, order_id: str = ORDER_ID):
    order = find(ORDERS, "order_id", order_id)
    if order.status != "placed":
        raise HTTPException(409, f"Order is already {order.status}")
    order.delivery_address = body.delivery_address
    return receipt("updated", f"Address of {order_id} changed")


@app.get("/products", operation_id="search_products", tags=["Products"], summary="Search the catalogue", response_model=list[Product],
         description="Match products by name and/or category.")
def search_products(query: str = Query("", description="Part of the product name", examples=["fryer"]),
                    category: str = Query("", description="kitchen, home or appliances")):
    return [p for p in PRODUCTS if query.lower() in p.name.lower() and (not category or p.category == category)]


@app.get("/products/{product_id}", operation_id="get_product", tags=["Products"], summary="Get a product and its stock",
         response_model=Product, description="Price and units available.", responses=NOT_FOUND)
def get_product(product_id: str = Path(description="Product id", examples=["PRD-1"])):
    return find(PRODUCTS, "product_id", product_id)


@app.get("/customers", operation_id="search_customers", tags=["Customers"], summary="Find shoppers", response_model=list[Shopper],
         description="Search shoppers by part of their name.")
def search_customers(name: str = Query("", description="Part of the name", examples=["Sana"])):
    return [s for s in SHOPPERS if name.lower() in s.name.lower()]


@app.get("/customers/{customer_id}", operation_id="get_customer", tags=["Customers"], summary="Get a shopper profile",
         response_model=Shopper, description="Loyalty tier and lifetime value.", responses=NOT_FOUND)
def get_customer(customer_id: str = Path(description="Shopper id", examples=["SHP-1"])):
    return find(SHOPPERS, "customer_id", customer_id)


@app.post("/customers/{customer_id}/vouchers", operation_id="issue_voucher", tags=["Customers"], summary="Give a goodwill voucher",
          response_model=Receipt, description="Issue store credit to a shopper.", responses=NOT_FOUND)
def issue_voucher(body: VoucherRequest, customer_id: str = Path(description="Shopper id", examples=["SHP-1"])):
    shopper = find(SHOPPERS, "customer_id", customer_id)
    return receipt("issued", f"INR {body.amount_inr} voucher issued to {shopper.name}")


@app.get("/support/tickets", operation_id="list_tickets", tags=["Support"], summary="List support tickets", response_model=list[Ticket],
         description="Open tickets, optionally for one shopper.")
def list_tickets(customer_id: str = Query("", description="Only this shopper's tickets")):
    return [t for t in TICKETS if not customer_id or t.customer_id == customer_id]


@app.post("/support/tickets", operation_id="create_ticket", tags=["Support"], summary="Open a support ticket",
          response_model=Receipt, description="Record a problem for the support team.", responses=NOT_FOUND)
def create_ticket(body: TicketRequest):
    find(SHOPPERS, "customer_id", body.customer_id)
    TICKETS.append(Ticket(ticket_id=f"TKT-{len(TICKETS) + 1}", status="open", **body.model_dump()))
    return receipt("open", f"Ticket TKT-{len(TICKETS)} opened")


@app.post("/support/refunds", operation_id="issue_refund", tags=["Support"], summary="Refund an order", response_model=Receipt,
          description="Send money back to the shopper. Large refunds should be approved by a supervisor.", responses=CONFLICT)
def issue_refund(body: RefundRequest):
    order = find(ORDERS, "order_id", body.order_id)
    if body.amount_inr > order.total_inr:
        raise HTTPException(409, "Refund is larger than the order total")
    return receipt("refunded", f"INR {body.amount_inr} refunded for {order.order_id}: {body.reason}")

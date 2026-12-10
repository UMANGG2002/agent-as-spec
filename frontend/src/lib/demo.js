import { Car, ShoppingBag, Landmark, Truck } from "lucide-react";

export const DEMO = [
  { tenant: "drivehub", user: "priya.sharma", name: "DriveHub", industry: "Car marketplace", person: "Priya Sharma", role: "Head of Sales", c: "#f97316", Icon: Car,
    blurb: "Find cars, quote finance, send offers and book test drives.",
    prompts: [
      ["Sedan + finance", "Automatic sedan under 12 lakh in Pune for Karan Malhotra. He earns 1.1 lakh a month, CIBIL 762, 2 lakh down. Where can he get finance?"],
      ["Book + offer", "Book a test drive of the Verna for Karan Malhotra on Saturday 11am and send him an offer with 25000 discount"],
      ["CNG on a budget", "Need a CNG car under 10 lakh in Pune, 5 years loan, CIBIL 720, I earn 60k a month"],
      ["Loan paperwork", "What documents do I need for a car loan, and which lender takes a 690 credit score?"],
      ["Family SUV", "Automatic SUV under 17 lakh in Mumbai for Fatima Shaikh, earns 2.1 lakh a month, CIBIL 802, trade-in MH02CD1122, finance options and insurance"],
      ["Reserve", "Reserve the Slavia for Ananya Joshi with 11000 deposit"],
    ] },
  { tenant: "cartnest", user: "rahul.mehta", name: "CartNest", industry: "E-commerce", person: "Rahul Mehta", role: "Head of Support", c: "#8b5cf6", Icon: ShoppingBag,
    blurb: "Resolve orders, refunds and tickets with approval limits." },
  { tenant: "credipath", user: "ananya.iyer", name: "CrediPath", industry: "Lending", person: "Ananya Iyer", role: "Chief Credit Officer", c: "#10b981", Icon: Landmark,
    blurb: "Underwriting, KYC and collections with inbox sign-off." },
  { tenant: "freightline", user: "vikram.singh", name: "FreightLine", industry: "Logistics", person: "Vikram Singh", role: "Operations Manager", c: "#0ea5e9", Icon: Truck,
    blurb: "Catch delays, reroute shipments and dispatch the fleet." },
];
export const demoFor = (t) => DEMO.find((d) => d.tenant === t);

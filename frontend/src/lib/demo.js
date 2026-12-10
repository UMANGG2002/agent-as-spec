import { Car, ShoppingBag, Landmark, Truck } from "lucide-react";

export const DEMO = [
  { tenant: "drivehub", user: "priya.sharma", name: "DriveHub", industry: "Car marketplace", person: "Priya Sharma", role: "Head of Sales", c: "#f97316", Icon: Car,
    blurb: "Find cars, quote finance, send offers and book test drives.",
    prompts: [
      ["Sedan + finance", "I'm looking for an automatic sedan under 12 lakh in Pune. I earn 1.1 lakh a month, my CIBIL is 762 and I can pay 2 lakh down. Where can I get finance?"],
      ["CNG on a budget", "I need a CNG car under 10 lakh in Pune on a 5-year loan. My CIBIL is 720 and I earn 60k a month. What are my options?"],
      ["Family SUV", "I want an automatic SUV under 17 lakh in Mumbai for my family. I earn 2.1 lakh a month, CIBIL 802. What would finance and insurance cost?"],
      ["Trade-in value", "What's my car worth as a trade-in? It's registration MH02CD1122."],
      ["Loan paperwork", "What documents do I need for a car loan, and will a lender accept a 690 credit score?"],
      ["Book a test drive", "Can I book a test drive of the Verna this Saturday at 11am?"],
    ] },
  { tenant: "cartnest", user: "rahul.mehta", name: "CartNest", industry: "E-commerce", person: "Rahul Mehta", role: "Head of Support", c: "#8b5cf6", Icon: ShoppingBag,
    blurb: "Resolve orders, refunds and tickets with approval limits." },
  { tenant: "credipath", user: "ananya.iyer", name: "CrediPath", industry: "Lending", person: "Ananya Iyer", role: "Chief Credit Officer", c: "#10b981", Icon: Landmark,
    blurb: "Underwriting, KYC and collections with inbox sign-off." },
  { tenant: "freightline", user: "vikram.singh", name: "FreightLine", industry: "Logistics", person: "Vikram Singh", role: "Operations Manager", c: "#0ea5e9", Icon: Truck,
    blurb: "Catch delays, reroute shipments and dispatch the fleet." },
];
export const demoFor = (t) => DEMO.find((d) => d.tenant === t);

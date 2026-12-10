import { BookOpen, Bot, CalendarClock, FlaskConical, LayoutDashboard, MessagesSquare, Network, Plug, ScrollText, Search, ShieldCheck, Store, Wand2 } from "lucide-react";

export const NAV = [
  ["Operate", [["map", "Agent map", Network], ["playground", "Playground", MessagesSquare], ["agents", "Agents", Bot], ["approvals", "Approvals", ShieldCheck], ["schedules", "Schedules", CalendarClock]]],
  ["Build", [["connect", "Connect a system", Plug], ["discover", "Discover tools", Search], ["builder", "Agent builder", Wand2], ["knowledge", "Knowledge", BookOpen]]],
  ["Govern", [["evals", "Evaluations", FlaskConical], ["market", "Marketplace", Store]]],
  ["Insights", [["overview", "Dashboard", LayoutDashboard], ["audit", "Audit log", ScrollText]]],
];
export const ROUTES = Object.fromEntries(NAV.flatMap(([, items]) => items.map(([id, label, Icon]) => [id, { label, Icon }])));

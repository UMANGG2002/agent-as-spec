"""Scheduled messages to agents: "every weekday at 09:00, ask the lending
digest agent for the pending queue". Each firing is an ordinary chat
message through the session manager, so it gets the same admission, rate
limits, guardrails, approvals, streaming and audit as a person typing it."""

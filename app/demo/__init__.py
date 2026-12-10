"""Demo workspaces: four sample client companies, each with a documented
REST backend (app/demo/backends), served by this app under /demo-apis/ when
DEMO_ENABLED=true (never in staging/production), and a seed (seed.py) that
onboards each one through the platform's real services -- capability
registration from the OpenAPI document, agent approval with tool policies,
knowledge, eval sets, schedules and a marketplace grant request."""

"""Sample client backends. In-memory data, reset on restart."""

from app.demo.backends import automotive, ecommerce, lending, logistics

BACKENDS = {"automotive": automotive.app, "ecommerce": ecommerce.app, "lending": lending.app,
            "logistics": logistics.app}

import copy
import unittest
from maintenance import BASE, TARGET, POSTGRES, classify, review, revalidate


class Maintenance(unittest.TestCase):
    def setUp(self):
        self.old = {"services": {
            "app": {"build": {"context": "/repo"}},
            "db": {"image": "postgres:16-alpine", "ports": [{"published": "5433", "target": 5432}],
                   "volumes": [{"type": "volume", "source": "axildb_pgdata", "target": "/var/lib/postgresql/data"}]},
            "docs": {"image": "mcr.microsoft.com/playwright:v1.60.0-noble"},
            "caddy": {"image": "caddy:2-alpine"}}}
        self.new = copy.deepcopy(self.old)
        for key in ("docs", "caddy"):
            self.new["services"][key] = {"build": {"context": "/repo",
                "dockerfile": "docker/security/" + key.title() + ".Dockerfile"}}
        self.assertEqual(classify(self.old, self.new), "B")
        db = self.new["services"]["db"]
        db["image"] = POSTGRES
        db["ports"][0]["host_ip"] = "127.0.0.1"
        self.images = dict(app="a", db="b", caddy="c")

    def test_bound_review(self):
        self.assertEqual(classify(self.old, self.old), "A")
        args = BASE, TARGET, self.old, self.new, self.images
        plan = review(*args, timestamp=100)
        self.assertFalse(plan["executable"])
        revalidate(plan, *args, now=101)
        with self.assertRaises(ValueError):
            revalidate(plan, *args, now=1000)
        with self.assertRaises(ValueError):
            revalidate(plan, BASE, BASE, *args[2:], now=101)
        with self.assertRaises(ValueError):
            revalidate(plan, *args[:-1], dict(self.images, db="other"), now=101)

    def test_unknown_changes(self):
        for key, value in [("privileged", True), ("network_mode", "host"),
                           ("volumes", ["/var/run/docker.sock:/socket"]), ("image", "postgres:17"),
                           ("ports", []), ("command", "changed"), ("unknown", True)]:
            changed = copy.deepcopy(self.new)
            changed["services"]["db"][key] = value
            self.assertEqual(classify(self.old, changed), "D")

    def test_production_private_database(self):
        for config in (self.old, self.new):
            del config["services"]["db"]["ports"]
            config["services"]["cloudflared"] = {"image": "cloudflare/cloudflared:latest"}
        plan = review(BASE, TARGET, self.old, self.new, self.images)
        self.assertIn("Keep PostgreSQL unpublished", plan["changes"])
        self.new["services"]["db"]["ports"] = [{"target": 5432, "published": "5433"}]
        self.assertEqual(classify(self.old, self.new), "D")
        del self.new["services"]["db"]["ports"]
        self.new["services"]["cloudflared"]["command"] = "changed"
        self.assertEqual(classify(self.old, self.new), "D")

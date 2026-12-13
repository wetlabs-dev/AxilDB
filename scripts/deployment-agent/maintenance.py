"""Read-only Phase I review. No execution or approval authority."""
import copy
import hashlib
import json
import time

BASE = "d8cb65126411d822b4d94f5368493b3579285169"
TARGET = "14f6de68a9cec3ad0b870351dc1ae443a9830080"
POSTGRES = "postgres:16.16-alpine3.25@sha256:38fc304aa5b136f221507ef048367b45c83eb46f171b72bb944de128966a79d6"


def classify(old, new):
    """Compare full resolved JSON including overrides. Unknown differences fail closed."""
    if old == new:
        return "A"
    try:
        expected = copy.deepcopy(old)
        services = expected["services"]
        db = services["db"]
        if db["image"] != "postgres:16-alpine" or len(db.get("ports", [])) > 1:
            return "D"
        port = db["ports"][0] if db.get("ports") else None
        if port is not None and (port["target"], str(port["published"]), port.get("host_ip"),
                port.get("protocol", "tcp")) != (5432, "5433", None, "tcp"):
            return "D"
        if not any(v.get("type") == "volume" and v.get("source") == "axildb_pgdata"
                   and v.get("target") == "/var/lib/postgresql/data" for v in db["volumes"]):
            return "D"
        db["image"] = POSTGRES
        if port is not None:
            port["host_ip"] = "127.0.0.1"
        if expected == new:
            return "C"
        for name, image, file in (
            ("caddy", "caddy:2-alpine", "Caddy"),
            ("docs", "mcr.microsoft.com/playwright:v1.60.0-noble", "Docs"),
        ):
            service = services[name]
            if service.pop("image") != image or "build" in service:
                return "D"
            service["build"] = {"context": services["app"]["build"]["context"],
                                "dockerfile": f"docker/security/{file}.Dockerfile"}
        if expected == new:
            return "C"
        services["db"] = old["services"]["db"]
        return "B" if expected == new else "D"
    except (KeyError, IndexError, ValueError, TypeError, AttributeError):
        return "D"


def review(current, target, old, new, images, timestamp=None):
    if (current, target) != (BASE, TARGET) or classify(old, new) != "C":
        raise ValueError("Unsupported release or infrastructure change")
    if old["services"]["caddy"] == new["services"]["caddy"]:
        raise ValueError("Incomplete Phase I change")
    if not images or not {"app", "db", "caddy"}.issubset(images):
        raise ValueError("Missing recovery image inventory")
    stamp = int(time.time()) if timestamp is None else timestamp
    plan = dict(current=current, target=target, category="C", expires=stamp + 900,
                previousImages=images, postgres=POSTGRES, databaseMajor=16,
                changes=["Rebuild Caddy", "Keep PostgreSQL unpublished" if not new["services"]["db"].get("ports") else "Bind PostgreSQL to loopback",
                         "Recreate application and workers", "Keep docs profile offline"],
                prerequisites=["Verified database and media restore", "Configuration and key recovery",
                               "Native amd64 validation", "Owner risk and downtime review"],
                rollback="Preserve volumes and previous images. No automatic database restore.",
                executable=False)
    # Config may contain secrets. Never serialize the resolved documents to the caller.
    payload = json.dumps([plan, old, new], sort_keys=True, separators=(",", ":"))
    return dict(plan, digest=hashlib.sha256(payload.encode()).hexdigest())


def revalidate(plan, current, target, old, new, images, now):
    issued = plan["expires"] - 900
    if not issued <= now < plan["expires"] or review(
            current, target, old, new, images, issued) != plan:
        raise ValueError("Expired or stale maintenance review")


def resolved(repo, revision, project, env, overlays=()):
    import subprocess
    if revision not in (BASE, TARGET):
        raise ValueError("Unreviewed revision")
    source = subprocess.check_output(["git", "-C", str(repo), "show", revision + ":docker-compose.yml"])
    command = ["docker", "compose", "--project-directory", str(repo), "--project-name", project,
               "--env-file", str(env), "--profile", "docs", "-f", "-"]
    for overlay in overlays:
        command.extend(["-f", str(overlay)])
    result = subprocess.run(command + ["config", "--format", "json"], input=source,
                            capture_output=True, timeout=60)
    if result.returncode:
        raise ValueError("Cannot resolve Compose configuration")
    return json.loads(result.stdout)


def host_review(agent, current, target):
    from pathlib import Path
    c = agent.c
    production = Path("/etc/axildb/production.compose.yml")
    connection = Path("/etc/axildb/deployment-connection.json")
    if (current, target) != (BASE, TARGET) or c.compose_files not in (
            [c.repository / "docker-compose.yml", production, connection],
            [c.repository / "docker-compose.yml"],
            [c.repository / "docker-compose.yml", Path("/etc/axildb/deployment-connection.json")]):
        raise ValueError("Unreviewed release or Compose override")
    overlay = connection if connection in c.compose_files else None
    if overlay:
        data = json.loads(overlay.read_text())
        if set(data) != {"services"} or not set(data["services"]) <= {"app", "events"}:
            raise ValueError("Unreviewed overlay")
        for service in data["services"].values():
            if set(service) != {"environment", "volumes"} or any(
                    v.get("type") != "bind" or v.get("read_only") is not True or
                    (v.get("source"), v.get("target")) not in {
                        ("/run/axildb-deploy", "/run/axildb-deploy"),
                        (str(c.secret_file), "/run/axildb-deploy-key/agent.key")}
                    for v in service["volumes"]):
                raise ValueError("Unreviewed deployment mounts")
            if service["environment"] != {
                    "AXILDB_DEPLOY_AGENT_SOCKET": "/run/axildb-deploy/agent.sock",
                    "AXILDB_DEPLOY_AGENT_KEY_FILE": "/run/axildb-deploy-key/agent.key"}:
                raise ValueError("Unreviewed deployment environment")
    configs = [resolved(c.repository, revision, c.project, c.env_file, c.compose_files[1:])
               for revision in (current, target)]
    if production in c.compose_files:
        for config in configs:
            services = config["services"]
            tunnel = services["cloudflared"]
            if (services["db"].get("ports") or tunnel.get("ports")
                    or tunnel.get("image") != "cloudflare/cloudflared:latest"
                    or tunnel.get("volumes") or tunnel.get("network_mode")
                    or any(service.get("privileged") for service in services.values())
                    or config["volumes"]["axildb_pgdata"]["name"] != "axildb_axildb_pgdata"
                    or not any(m.get("source") == "/etc/axildb/Caddyfile"
                               and m.get("target") == "/etc/caddy/Caddyfile"
                               and m.get("read_only") is True
                               for m in services["caddy"]["volumes"])):
                raise ValueError("Unexpected production topology")
    images = {}
    for service in [*c.services, "db", "caddy"] + (["cloudflared"] if production in c.compose_files else []):
        ids = agent.run(agent.compose("ps", "-q", service)).split()
        if len(ids) != 1:
            raise ValueError("Missing running service")
        images[service] = agent.run(["docker", "inspect", "--format", "{{.Image}}", ids[0]])
    return review(current, target, *configs, images)


def infrastructure_scope(paths):
    """Summarize trusted Git path categories without returning configuration."""
    scope = set()
    for path in paths:
        if path in ('docker/phase2/roles.sql', 'scripts/oauth/database-role.sql'):
            scope.add('database privileges and credentials')
        elif path in ('Caddyfile', 'docker/security/Caddy.Dockerfile'):
            scope.add('Caddy')
        elif path == 'docker/security/Docs.Dockerfile':
            scope.add('offline documentation')
        elif path == 'scripts/deployment-agent/storage_stage.py':
            scope.add('storage ownership')
        elif path:
            scope.add('runtime images and provisioning')
    return sorted(scope)

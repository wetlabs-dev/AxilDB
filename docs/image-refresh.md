# December image review

These changes prepare replacement images. Application Updates does not replace a running database, connector or trusted controller. Keep the current and recovery assessments enabled until the owner has reviewed and verified their replacements. The version and digest of a connector on a server cannot be inferred from this branch.

* The amd64 tunnel recipe copies the vendor’s static executable, certificate store and user files. The offline test checks the executable checksum, architecture, static linkage, non-root user and CLI startup. It makes no live tunnel connection. Before any service change, verify DNS, certificate validation, routing, rollback and connector health on an isolated test tunnel with owner approval.
* The local database uses the existing hardened PostgreSQL 16 recipe. Build it explicitly before starting a fresh Compose project. The original pinned image remains necessary for the old-volume and rollback tests. Never point a test at production data.
* The standalone documentation profile runs distribution Chromium. Its offline test uses the application lockfile and verifies a real browser capture. No application dependency versions changed.
* The replacement reports are independent of the historical image reports. Retain the raw JSON, CycloneDX inventories, scanner database metadata and image IDs. An empty inventory is a failure. The existing register and tunnel decisions do not transfer to a new image.
* The owner-installed controller currently rejects these protected file changes. The proposed controller recognizes the complete pinned set and rejects drift or reversion. Review and rehearse it separately before installation. Keep deployment blocked until the active and recovery findings have been resolved and the owner approves any host changes.

## Connector follow-up · 24 December

The connector sets `NO_AUTOUPDATE=true` so the administrator controls upgrades through reviewed images. The offline test checks that setting. The owner verified registration, public readiness, OAuth discovery and unchanged peer identities with amd64 image ID `sha256:18bc21b1845c9f9d32d463632f70b0b295d9ed446ed1dfc572dbac8b47d36194`. This is a local image ID. Compare the rebuilt image independently, including its executable and configuration.

The follow-up scan found zero matches on that connector and on the development PostgreSQL build. It still reported 14 matches on the previous connector, 43 on the legacy connector and 86 on the legacy PostgreSQL base. These are package/advisory pairs. The running database has a different image ID from both database scans. Inventory and scan that exact image before choosing a database change. Keep recovery images and historical checks intact pending separate review.

## Verified database and recovery scope · 24 December

An offline export from the running database image matched OCI index `sha256:01c4ca50d3d2f99e32d209e11bd6692bb961d513fe54b8c78fdabdf48fe6a3f9`. The amd64 manifest, configuration and all 11 layers verified. Trivy 0.77.0 with the 24 December 13:16 UTC database reported zero matches in the image and its CycloneDX inventory. Both the export and rebuild contained 46 Alpine packages. Only apk-tools and libapk differed (3.0.13-r0 installed, 3.0.15-r0 rebuilt). The package inventory identified alpine-release 3.25.1-r0 despite the scanner banner reporting 3.25.0. The final layer removed gosu. This assessment covers the image, not database contents or host configuration. No database replacement is indicated by the earlier base-image findings.

The current CI profile scans the rebuilt connector and PostgreSQL recipes. Recovery uses the database image recorded by the backup. The retained previous connector is a separate rollback risk, checked against its own original decision. Legacy fixtures remain under a separate blocking scan. Never apply an exception from one image to another. A clean build does not clear either historical report. Retiring a recovery path requires separate owner review and tested alternatives.

The owner-only package-refresh transition starts from the reviewed heap controller at 9beb7037e455. It exchanges only web_release.py, retains the prior controller for rollback and verifies the complete reviewed input set. The offline fixture exercises exchange, failed readiness and recovery. Production review, installation and verification require separate owner action before Application Updates can accept this release.

## Connector retirement review repair

A successful image refresh controller exchange can still leave the container review blocked. The original infrastructure record predates the separately approved connector exchange. Do not edit that record or remove either connector image.

For an installation already on the reviewed image refresh controller, the owner can package the correction with `python3 -IB scripts/deployment-agent/workflow_maintenance.py package-connector-repair OUTPUT`. This package replaces only the Phase I retirement module. It requires the installed image refresh dispatcher and the exact previous retirement module. Keep the previous exchange directory and make a fresh verified recovery point. Review the checksum and prerequisites before separately authorizing installation. Verify all storage policies immediately after the exchange. Use the correction archive for its own rollback, which restores the previous guard and its known connector mismatch. Do not chain earlier rollback packages or start cleanup on a failed review.

The guard links the protected connector journal to the original overlay checksum, checks the environment fingerprint and pinned base, and reproduces each overlay by changing only the approved connector reference. The active state requires the replacement image. Prepared and restored states require the original. Interrupted operations, untrusted records and unexpected configurations block retirement. The prior and current identities remain protected. This repair grants no new deletion authority and changes no vulnerability decision.

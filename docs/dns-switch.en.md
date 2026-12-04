# Maintain a domain or switch nodes using the legacy DNS method

[简体中文](dns-switch.md) · **English**

Use this guide for an existing single-node publication or a legacy deployment. To select a machine from a web page, use a [fixed gateway](gateway.en.md). Gateway members reject the DNS publication and takeover commands described here.

## Publish in stages or rename a domain

To publish an existing local workstation on your domain for the first time, run:

```sh
npm run native:publish -- --domain desk.example.com --zone example.com --prepare-only
systemctl --user restart codex-cloud-panel.service
npm run native:tunnel
npm run native:publish -- --domain desk.example.com --zone example.com --commit-only
```

The token defaults to the private file `secrets/cf_token`. To change domains, pass `--rename` in **both** stages for the new target. Renaming works within the original account and zone. Publication stops if the target has unrelated records or routes.

Publication prepares the local configuration and checks the private entry and host readiness before writing remote changes. If someone changes the configuration after preparation, the operation stops and keeps its recovery record. After an interruption, resume the original target. Avoid starting a second publication or editing DNS while recovery is in progress.

To roll back, first compare `data/cloudflare-publication.json` with the actual remote state. Then use the original target:

```sh
npm run native:publish -- --domain desk.example.com --zone example.com --rollback
```

Keep recovery files private. They may contain a runtime token or a snapshot of private configuration. A full `deploy` leaves an unfinished publication from another process for explicit recovery.

## Switch a fixed domain between nodes

With the legacy `native:activate` command, the target machine changes the DNS for the shared domain. This method has no web directory of nodes. Each machine keeps its own management token file and uses it for every DNS switch. Use the gateway procedure for nodes that already belong to a fixed gateway.

Enable the shared identity on the machine serving the entry. Then perform the same initial setup on each candidate machine.

```sh
npm run native:activate -- --domain desk.example.com --zone example.com
```

After initialization, run the following on the machine that should take over.

```sh
npm run native:activate
npm run native:activate -- --status
```

Activate one machine at a time. There is no cross-host atomic DNS lock. If the outcome is unknown, check `--status` first. If necessary, explicitly run `--resolve-unknown` to reconcile and finalize the operation. It neither resubmits the switch nor removes a newer entry installed by someone else.

Each node keeps separate logins, drafts and requests. Existing tasks stay on their original machine. To move to a fixed gateway later, follow the [migration procedure](gateway-migration.en.md).

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)

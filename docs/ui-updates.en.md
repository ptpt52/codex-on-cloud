# Update the web interface

[简体中文](ui-updates.md) · **English**

For a normal upgrade, follow [Operations](operations.en.md) and run `git pull --ff-only` followed by `npm run deploy`. For an update confined to existing static UI assets, you can publish just the interface.

```sh
npm run reload-ui
```

The command verifies the complete asset set through the private local interface before switching the published UI revision. The task host keeps running. Open pages can finish their work. When the page offers the update, save any drafts and refresh manually.

The panel creates `ui-reload.sock` in its private runtime directory when it starts. An existing installation moves to this location after a normal panel update.

## Choose the update scope

Use the UI-only command for changes to existing HTML, CSS and browser scripts. For backend, permission, protocol, file service or helper changes, update the components listed in the [maintenance table](operations.en.md#update-the-project).

Register new browser modules in the [UI asset allowlist](../panel/ui-assets.mjs). Check their imports and offline loading. The panel generates its offline cache list from the allowlist. It preserves the authenticated paths for the desktop and terminal viewers and binds every URL to its entry subpath and asset revision. Changes to the allowlist or its generation rules require a normal panel update. If asset, module or offline-manifest validation fails, the current UI stays published.

Updates to the desktop or terminal host require a separate maintenance window. Keep the pinned dependencies during recovery. An interface refresh cannot add a backend capability, install a new forwarding EXE or replace a Mac ZIP. Rebuild and download helpers when their code changes.

Verify the UI revision, source commit and helper build separately. A documentation-only change needs neither a deployment nor a helper rebuild. See the [deployment checklist](deployment-checklist.en.md) for the full acceptance criteria.

If a draft fails to save, copy or export it before leaving. Browser restrictions apply to native reload and close prompts. [Browser storage and failed writes](browser-preferences.en.md#refresh-multiple-pages-and-storage-failures)

## File services and older task hosts

New installations use a separate file service. To migrate an older host, install and verify the new files service first, then point the panel at an unused `FILE_AGENT_PORT`. The task host can stay up throughout the migration. See the [configuration reference](deployment-config.en.md) and [service recovery](reliability.en.md).

The service worker caches public interface assets only. Authenticated API responses, desktop frames and files stay out of that cache. Older page and asset revisions are retained within limits. If an old revision is no longer available, the page asks you to save drafts and refresh. It does not replay input.

Versioned public scripts, stylesheets and other static assets with a `ui` revision may stay in the browser's private cache for one day. noVNC ships as one prebuilt module, reducing the request chain on first opening the desktop. It is cached with the UI revision. HTML, APIs, files and the service worker script continue to disable HTTP caching. Unversioned resources do not use the one-day policy. On root and node-subpath entries, module imports use the revision of the page that loaded them.

After changing noVNC's version or build entry, install the dependencies from the lockfile and run `npm run build:novnc`. Commit the bundle, input hash manifest and upstream license records under `panel/public/vendor/` together. `npm test` rebuilds and compares the output, pinned dependencies and size limits. Deployments use the committed artifact directly. The bundle contains library code. Authenticated APIs, desktop frames and input continue to use the protected channels. Adding the bundle to the asset allowlist for the first time requires a normal panel update.

[Documentation](README.en.md) · [Deployment options](deployment.en.md) · [Operations and troubleshooting](operations.en.md)

# The pinned pilot build

A district pilot approves one version of AscendEd. The main site is rebuilt from every master commit, and an
installed app offers each new version when it is published, so the pilot uses its own address instead: a
separate Cloudflare Worker, `ascended-pilot`, that changes only when a pilot version is deployed by hand.

- The pilot device installs the app from the pilot address only. Its data stays on that device and is separate
  from any install of the main site (a different address is a different site to the browser).
- While nothing is deployed to the pilot Worker, the app on the device never sees an update.
- The Android app is already pinned: an APK is one fixed version.

## Publish a pilot version

Run these on a computer with Node.js and a Cloudflare account that can deploy Workers.

1. Tag the approved commit (use the version shown in Settings and the changelog):

   ```sh
   git checkout master && git pull
   git tag pilot-v4.8.0
   git push origin pilot-v4.8.0
   ```

2. Build and deploy that tag:

   ```sh
   git checkout pilot-v4.8.0
   npm ci
   npm run build:static
   npx wrangler@4 deploy --config wrangler.pilot.jsonc
   ```

   The first deploy creates the Worker and prints its address
   (`https://ascended-pilot.<your-account>.workers.dev`). Give that address to the district.

3. On the pilot iPad, open the pilot address in Safari, then Share → Add to Home Screen.

## Changing the pilot version

Only with the district's approval: tag the new commit (`pilot-v4.9.0`), repeat step 2, and record the change.
The installed app then offers the update; it does not reload on its own in the middle of a session.

## Ending the pilot

Delete the data on the device (Settings → Delete All Data…, then remove the app from the Home Screen), then delete the `ascended-pilot` Worker in the Cloudflare dashboard.

# The pinned pilot build

A district pilot approves one version of Tallymetrics. The main site is rebuilt from every master commit, and an
installed app offers each new version when it is published, so the pilot uses its own address instead: a
separate Cloudflare Worker, `ascended-pilot`, that changes only when a pilot version is deployed by hand.
The Worker keeps the app's former name on purpose: renaming it would give the pilot a new address, and a new
address starts with no data.

- The pilot device installs the app from the pilot address only. Its data stays on that device and is separate
  from any install of the main site (a different address is a different site to the browser).
- While nothing is deployed to the pilot Worker, the app on the device never sees an update.
- The Android app is already pinned: an APK is one fixed version.

## Publish a pilot version

1. Tag the approved commit, named after the version shown in Settings and the changelog (`pilot-v4.8.2` for
   4.8.2). Either way works:

   - **On GitHub (a phone is fine):** Releases → Draft a new release → Choose a tag, type `pilot-v4.8.2` and
     choose "Create new tag", target **master**. Title it "Pilot 4.8.2", tick "Set as a pre-release", and
     publish.
   - **With git:**

     ```sh
     git checkout master && git pull
     git tag -a pilot-v4.8.2 -m "Pilot build 4.8.2"
     git push origin pilot-v4.8.2
     ```

2. Build and deploy that tag, on a computer with Node.js and a Cloudflare account that can deploy Workers:

   ```sh
   git clone https://github.com/Meepzilla/Tallymetrics.git   # or, in an existing copy: git fetch --tags
   cd Tallymetrics
   git checkout pilot-v4.8.2
   npm ci
   npm run build:static
   npx wrangler@4 deploy --config wrangler.pilot.jsonc
   ```

   The first `wrangler` run asks you to log in to Cloudflare in a browser. The first deploy creates the Worker
   and prints its address (`https://ascended-pilot.<your-account>.workers.dev`). Give that address to the
   district.

3. On the pilot iPad, open the pilot address in Safari, then Share → Add to Home Screen.

## Changing the pilot version

Only with the district's approval: tag the new commit (`pilot-v4.9.0`) as in step 1, repeat step 2, and record the change.
The installed app then offers the update; it does not reload on its own in the middle of a session.

## Ending the pilot

Delete the data on the device (Settings → Delete All Data…, then remove the app from the Home Screen), then delete the `ascended-pilot` Worker in the Cloudflare dashboard.

# Google setup for email (step 5)

Everything here is free. Nothing sends until you resume a mailbox in Settings **and** turn on Email sending.
Do the parts in order. Each part says what to send back to the agent session.

---

## Part 1. Google Cloud project (once, about 5 minutes)

Sign in at https://console.cloud.google.com with the **admin account of your Google Workspace** (the one that manages unmutedstudio.com).

1. Top bar: project picker, then **New project**. Name it `Unmuted Agent`, then **Create**. Make sure it's selected.
2. Search bar: **Gmail API**, then **Enable**.
3. (Only for the Postmaster spam check) search **Gmail Postmaster Tools API**, then **Enable**.

## Part 2. Service account: how the agent sends (about 5 minutes)

One service account sends and reads for every sending mailbox. No mailbox password is ever stored.

1. Menu: **IAM & Admin**, then **Service Accounts**, then **Create service account**.
2. Name: `unmuted-sender`. Click **Create and continue**, skip the roles, then **Done**.
3. Click the new account, open the **Keys** tab, then **Add key**, **Create new key**, **JSON**, **Create**. A `.json` file downloads. Keep it private.
   - If Google says *"Service account key creation is disabled"*: Menu **IAM & Admin**, then **Organization Policies**. Find **Disable service account key creation**. There may be two with that name: the one the error names (`iam.managed.disableServiceAccountKeyCreation`) and the older `iam.disableServiceAccountKeyCreation`; turn off both if both are enforced. Do it on the project, not the whole organization: click **Manage policy**, choose **Override parent's policy**, add a rule set to **Off**, and save. You need the "Organization Policy Administrator" role; as the Workspace super admin you can grant it to yourself under IAM. Then repeat step 3.
4. On the service account's **Details** tab, copy the **Unique ID** (a long number). That is its Client ID.

## Part 3. Allow it in Google Workspace (about 3 minutes)

1. Go to https://admin.google.com, then **Security**, **Access and data control**, **API controls**.
2. **Manage Domain Wide Delegation**, then **Add new**.
3. Client ID: the Unique ID from Part 2.
4. OAuth scopes (paste as one line):
   ```
   https://www.googleapis.com/auth/gmail.send,https://www.googleapis.com/auth/gmail.readonly,https://www.googleapis.com/auth/postmaster.readonly
   ```
5. **Authorize**. It can take up to an hour to start working.

Secondary domains: add them to the same Workspace (**Account**, **Domains**, **Manage domains**, **Add a domain**, choose **Secondary domain**) and this one authorisation covers their mailboxes too. A domain in a separate Workspace account needs Part 3 repeated there.

## Part 4. Each sending mailbox

For every mailbox (for example `abhinav@yourdomain.com`):

1. admin.google.com: **Directory**, **Users**, **Add new user**.
2. DNS records for its domain, at your domain registrar:
   - **SPF**: a TXT record on the domain itself: `v=spf1 include:_spf.google.com ~all`
   - **DKIM**: admin.google.com: **Apps**, **Google Workspace**, **Gmail**, **Authenticate email**. Pick the domain, then **Generate new record**. Add the TXT record it shows, wait an hour, then click **Start authentication**.
   - **DMARC**: a TXT record named `_dmarc`: `v=DMARC1; p=none; rua=mailto:abhinav@yourdomain.com` (use a mailbox on your own domain, never influensal.com).
3. In the agent: **Settings**, then **Sending mailboxes**. Add the address. It starts **paused**. Tick "Already warmed up" only for a mailbox that has been sending normally for a few weeks.

**Send back:** the downloaded `.json` file's location on your computer and one mailbox address. The agent stores the key (never shown or committed) and checks it can sign in as that mailbox:

```powershell
npm run google-key -- "C:\Users\admin\Downloads\your-key-file.json" abhinav@yourdomain.com
```

## Part 5. Your own Gmail: LinkedIn and X notifications (about 5 minutes)

The notification emails stay in your own Gmail. Filters label them, and the agent only ever searches that label, read-only. It never reads, changes or deletes anything else.

**Label and filters** (in your own Gmail, in a browser):

1. Left sidebar: **Labels**, then **+**. Create `Unmuted`. Create another label `Notifications`, tick **Nest label under**, and pick `Unmuted`.
2. Search bar: click the **Show search options** icon. In **From**, paste:
   ```
   messages-noreply@linkedin.com OR invitations@linkedin.com OR invitations-noreply@linkedin.com
   ```
   Click **Create filter**. Tick **Apply the label** and pick `Unmuted/Notifications`. Tick **Never send it to Spam**. Click **Create filter**.
3. Same again with **From**:
   ```
   notify@x.com OR notify@twitter.com OR info@x.com
   ```
4. Make sure the emails come at all:
   - LinkedIn: **Settings**, **Communications**, **Email**: **Messages** and **Invitations** on.
   - X: **Settings**, **Notifications**, **Preferences**, **Email notifications**: **Direct messages**, **New followers**, **Replies** and **Mentions** on.

**Read-only sign-in client** (in the Google Cloud project from Part 1):

1. Menu: **Google Auth Platform** (or **APIs & Services**, **OAuth consent screen**). Click **Get started**.
2. App name `Unmuted Agent`, support email: your own. Audience: **External**. Contact email: your own. Finish.
3. **Audience**, then **Publish app**, then **Confirm**. (In "Testing" Google signs the agent out every 7 days.)
4. **Clients**, then **Create client**. Type **Desktop app**, name `Unmuted Agent`, **Create**. Copy the **Client ID** and **Client secret**.

**Send back:** the Client ID and Client secret (paste them into `.env` yourself as `GOOGLE_CLIENT_ID=` and `GOOGLE_CLIENT_SECRET=`, or ask the agent to). Then run:

```powershell
npm run google-signin
```

Open the link it prints and sign in with your own Gmail. Google shows "Google hasn't verified this app" because it's your own private app: click **Advanced**, then **Go to Unmuted Agent**, then allow **"View your email messages and settings"** (read-only). The script says how many labelled notifications it found.

## Part 6. Optional: seed inbox and Postmaster Tools (spec 10.5)

- **Seed test.** Create a fresh free Gmail for this alone. Each sending day, every mailbox that sends a cold email also sends one copy to it, and the next day the agent checks whether it landed in Spam. In spam means every mailbox pauses itself. To connect it, run `npm run google-signin -- --seed` and sign in with that Gmail.
- **Postmaster Tools.** At https://postmaster.google.com add each sending domain and verify it with the TXT record shown. Tell the agent which Workspace user did this. Google only shows data once it sees enough daily email from the domain (often a hundred or more a day to Gmail users), so expect "no data" for a while.

## Part 7. Test send to yourself, then go live

1. The agent runs one real test: the 6 emails for Jog and Induction Labs, in 2 threads, to your own address only:
   ```powershell
   npm run email-test -- live --from abhinav@yourdomain.com --to you@yourdomain.com
   ```
2. When plan pages are live (step 6) and January 4 is close: **Settings**, set **Email 1 opener** to `media_team`, **Resume** each mailbox, then turn on **Email sending**.

// One-time: store the Workspace service account key and test it against one sending mailbox.
//   npm run google-key -- "C:\path\to\key.json" mailbox@yourdomain.com
// Saves the key to .env as base64 (never printed), then signs in as the mailbox and reads its profile.
import { readFileSync, writeFileSync } from "node:fs";
import { gmailApi, workspaceToken } from "../src/lib/google";

const [file, mailbox] = process.argv.slice(2);
if (!file || !mailbox) throw new Error('Use: npm run google-key -- "C:\\path\\to\\key.json" mailbox@yourdomain.com');
const key = JSON.parse(readFileSync(file, "utf8"));
if (key.type !== "service_account" || !key.private_key || !key.client_email) throw new Error("That file isn't a service account key.");
const b64 = Buffer.from(JSON.stringify(key)).toString("base64");
let text = readFileSync(".env", "utf8");
text = /^GOOGLE_SERVICE_ACCOUNT_JSON=.*$/m.test(text) ? text.replace(/^GOOGLE_SERVICE_ACCOUNT_JSON=.*$/m, `GOOGLE_SERVICE_ACCOUNT_JSON=${b64}`) : `${text.trimEnd()}\nGOOGLE_SERVICE_ACCOUNT_JSON=${b64}\n`;
writeFileSync(".env", text);
process.env.GOOGLE_SERVICE_ACCOUNT_JSON = b64;
console.log(`Saved the key for ${key.client_email} to .env (not shown). Client ID for domain-wide delegation: ${key.client_id}`);
const token = await workspaceToken(mailbox);
const profile = await gmailApi(token, "profile");
console.log(`Signed in as ${profile.emailAddress}: sending and reading work.`);

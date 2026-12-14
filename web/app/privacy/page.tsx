import { Wordmark } from "@/components/ui";

export const metadata = { title: "Privacy policy · Unmuted Agent" };

// Public page: Google needs it to publish the read-only Gmail sign-in app.
export default function Privacy() {
  return (
    <main className="mx-auto max-w-2xl space-y-6 p-6 py-16 leading-relaxed">
      <Wordmark />
      <h1 className="up-display text-[2.4rem] leading-[1.05]">Privacy policy</h1>
      <p className="up-mute">Unmuted Agent. Last updated December 15, 2026.</p>

      <p>Unmuted Agent is a private tool used only by Unmuted Studio (unmutedstudio.com). It is not offered to anyone else, and only the owner&apos;s account can sign in.</p>

      <h2 className="text-xl font-medium">What it reads</h2>
      <p>When the owner connects a Gmail account, the agent asks Google for read-only access. It only ever searches one label, Unmuted/Notifications, which holds LinkedIn and X notification emails. It reads the sender, subject and text of those emails to see which people replied, so the owner gets an alert and stops any further messages to them.</p>
      <p>It never reads any other email, and it never sends, changes, labels or deletes anything in that Gmail account.</p>

      <h2 className="text-xl font-medium">What it keeps</h2>
      <p>It keeps a short record of each reply it finds (who replied, when, and the reply text) in a private database, so the owner can answer it. Nothing is sold, shared with third parties or used for advertising.</p>

      <h2 className="text-xl font-medium">Google user data</h2>
      <p>Use of information received from Google APIs follows the Google API Services User Data Policy, including its Limited Use requirements.</p>

      <h2 className="text-xl font-medium">Removing access</h2>
      <p>The owner can remove the agent&apos;s access at any time at myaccount.google.com/permissions. To ask for any stored data to be deleted, email abhinav@unmutedstudio.com.</p>
    </main>
  );
}

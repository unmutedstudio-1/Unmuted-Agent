// Prints a one-time localhost login URL for the owner (dev screenshots only). Uses the server key.
const url = process.env.SUPABASE_URL!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const r = await fetch(`${url}/auth/v1/admin/generate_link`, {
  method: "POST", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
  body: JSON.stringify({ type: "magiclink", email: "unmutedstudio.com@gmail.com" }),
});
const j = await r.json();
const hash = j.hashed_token ?? j.properties?.hashed_token;
console.log(hash ? `http://localhost:3000/auth/confirm?type=magiclink&token_hash=${hash}` : `failed ${r.status}`);

export {};

// Creates the one login user for the Send Desk (Supabase Auth, email link only). Prints no secrets.
const url = process.env.SUPABASE_URL!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const email = "unmutedstudio.com@gmail.com";
const h = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
const list = await (await fetch(`${url}/auth/v1/admin/users?per_page=200`, { headers: h })).json();
const users = list.users ?? [];
console.log("existing users:", users.map((u: any) => u.email));
if (!users.some((u: any) => u.email === email)) {
  const r = await fetch(`${url}/auth/v1/admin/users`, { method: "POST", headers: h, body: JSON.stringify({ email, email_confirm: true }) });
  const j = await r.json();
  console.log("created:", r.status, j.email ?? j.msg ?? j.error_description);
}

export {};

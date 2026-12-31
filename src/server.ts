import { api21, db, handleSession, kv, school21, secrets, session } from "@21id/app/server";
import { createApp } from "./app.ts";

export default {
  fetch: createApp({
    db,
    kv,
    handleSession,
    session,
    school: (method, params) => school21(method as "student", null, params),
    api21,
    secret: (name) => secrets.get(name),
  }),
};

import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 15_000 });
import { openDatabase } from "../src/database.js";
import { installInitialAdmin } from "../src/install-admin.js";
import type { ModelClient } from "../src/llm.js";
import { buildServer } from "../src/server.js";

const input = {
  title: "企业应用平台",
  prodAdminUrl: "postgres://platform@127.0.0.1:5432/prod",
  testAdminUrl: "postgres://platform@127.0.0.1:5432/test",
  registryAddress: "registry.internal",
};

describe("project session management", () => {
  let app: Awaited<ReturnType<typeof buildServer>> | undefined;

  afterEach(async () => {
    await app?.close();
  });

  it("lists sessions by project, creates new ones, and isolates messages", async () => {
    const databaseUrl = process.env.DATABASE_SYSTEM_URL;
    expect(databaseUrl, "缺少 DATABASE_SYSTEM_URL").toBeTruthy();
    const database = await openDatabase(databaseUrl!);
    await database.migrate();
    await database.query("delete from sessions");
    await database.query("delete from users");
    await database.query("delete from projects");
    const config = await database.readConfig();
    await database.saveConfig({
      ...config,
      "model.baseUrl": "http://model.internal",
      "model.name": "local",
      "model.apiKey": "test-key",
    });
    await database.close();
    const installed = await installInitialAdmin(databaseUrl!, input);
    const silentModel: ModelClient = async () => ({ message: { role: "assistant", content: null } });
    app = await buildServer({ databaseUrl, modelClient: silentModel });

    const adminLogin = await app.inject({
      method: "POST",
      url: "/api/session/login",
      payload: { username: "admin", password: installed.password },
    });
    const adminCookie = adminLogin.cookies.find((cookie) => cookie.name === "platform_session")!.value;
    const created = await app.inject({
      method: "POST",
      url: "/api/projects",
      cookies: { platform_session: adminCookie },
      payload: { name: "请假审批" },
    });
    const code = created.json().project.code as string;
    const other = await app.inject({
      method: "POST",
      url: "/api/projects",
      cookies: { platform_session: adminCookie },
      payload: { name: "库存" },
    });
    const otherCode = other.json().project.code as string;
    const otherSessions = await app.inject({
      method: "GET",
      url: "/api/sessions",
      cookies: { platform_session: adminCookie },
    });
    const otherSession = (otherSessions.json().sessions as Array<{ id: string; projectCode: string }>).find(
      (session) => session.projectCode === otherCode,
    )!;

    const initial = await app.inject({
      method: "GET",
      url: "/api/sessions",
      cookies: { platform_session: adminCookie },
    });
    const defaultSession = (initial.json().sessions as Array<{ id: string; projectCode: string; title: string }>).find(
      (session) => session.projectCode === code,
    )!;
    expect(defaultSession.title).toBe("新会话");

    const createdSession = await app.inject({
      method: "POST",
      url: `/api/projects/${code}/sessions`,
      cookies: { platform_session: adminCookie },
      payload: {},
    });
    expect(createdSession.statusCode).toBe(201);
    const second = createdSession.json().session as { id: string; title: string };
    expect(second.title).toBe("新会话");

    const sent = await app.inject({
      method: "POST",
      url: `/api/sessions/${second.id}/messages`,
      cookies: { platform_session: adminCookie },
      payload: { body: "第二个会话内容" },
    });
    expect(sent.statusCode).toBe(201);
    expect(sent.json().sessionId).toBe(second.id);

    const secondMessages = await app.inject({
      method: "GET",
      url: `/api/sessions/${second.id}/messages`,
      cookies: { platform_session: adminCookie },
    });
    expect(secondMessages.json().messages).toEqual([{ role: "user", body: "第二个会话内容" }]);

    const defaultMessages = await app.inject({
      method: "GET",
      url: `/api/sessions/${defaultSession.id}/messages`,
      cookies: { platform_session: adminCookie },
    });
    expect(defaultMessages.json().messages).toEqual([]);

    const refreshed = await app.inject({
      method: "GET",
      url: "/api/sessions",
      cookies: { platform_session: adminCookie },
    });
    const titled = (refreshed.json().sessions as Array<{ id: string; title: string }>).find((session) => session.id === second.id)!;
    expect(titled.title).toBe("第二个会话内容");

    const projectScoped = await app.inject({
      method: "GET",
      url: `/api/projects/${code}/messages?sessionId=${second.id}`,
      cookies: { platform_session: adminCookie },
    });
    expect(projectScoped.json().messages).toEqual([{ role: "user", body: "第二个会话内容" }]);

    const wrongProject = await app.inject({
      method: "GET",
      url: `/api/projects/${otherCode}/messages?sessionId=${second.id}`,
      cookies: { platform_session: adminCookie },
    });
    expect(wrongProject.statusCode).toBe(400);

    const registered = await app.inject({
      method: "POST",
      url: "/api/account/register",
      payload: { username: "employee", displayName: "员工", password: "secret-pass" },
    });
    const employeeCookie = registered.cookies.find((cookie) => cookie.name === "platform_session")!.value;
    const employeeSessions = await app.inject({
      method: "GET",
      url: "/api/sessions",
      cookies: { platform_session: employeeCookie },
    });
    expect(employeeSessions.json().sessions).toEqual([]);
    const forbidden = await app.inject({
      method: "GET",
      url: `/api/sessions/${second.id}/messages`,
      cookies: { platform_session: employeeCookie },
    });
    expect(forbidden.statusCode).toBe(404);

    const otherProjectSession = await app.inject({
      method: "POST",
      url: `/api/projects/${otherCode}/sessions`,
      cookies: { platform_session: adminCookie },
      payload: {},
    });
    expect(otherProjectSession.statusCode).toBe(201);
    expect(otherProjectSession.json().session.projectCode).toBe(otherCode);
    expect(otherSession.id).not.toBe(otherProjectSession.json().session.id);
  });
});

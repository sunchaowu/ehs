import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../src/database.js";
import { installInitialAdmin } from "../src/install-admin.js";
import { sessionToolDefinitions } from "../src/requirement-tools.js";
import { buildServer } from "../src/server.js";

const input = {
  title: "企业应用平台",
  prodAdminUrl: "postgres://platform@127.0.0.1:5432/prod",
  testAdminUrl: "postgres://platform@127.0.0.1:5432/test",
  registryAddress: "registry.internal",
};

const digest = `sha256:${"a".repeat(64)}`;

describe("requirement session tools", () => {
  let app: Awaited<ReturnType<typeof buildServer>> | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it("exposes confirmation and authorization tools to the model", () => {
    const names = sessionToolDefinitions().map((tool) => tool.function.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "grant_role",
        "revoke_grant",
        "assign_role",
        "unassign_role",
        "add_project_member",
        "remove_project_member",
        "confirm_solution",
        "build_candidate",
        "confirm_publication",
      ]),
    );
  });

  it("executes confirmation, image build, and authorization through the tool endpoint", async () => {
    const databaseUrl = process.env.DATABASE_SYSTEM_URL;
    expect(databaseUrl, "缺少 DATABASE_SYSTEM_URL").toBeTruthy();
    const database = await openDatabase(databaseUrl!);
    await database.migrate();
    await database.query("delete from sessions");
    await database.query("delete from users");
    await database.query("delete from projects");
    const initialConfig = await database.readConfig();
    await database.saveConfig({
      ...initialConfig,
      "test.requirePassBeforePublish": false,
      "scheduler.defaultNodePool": "",
    });
    await database.close();
    const installed = await installInitialAdmin(databaseUrl!, input);
    app = await buildServer({
      databaseUrl,
      imageBuilder: async () => ({ digest }),
    });
    const login = await app.inject({
      method: "POST",
      url: "/api/session/login",
      payload: { username: "admin", password: installed.password },
    });
    const cookie = login.cookies.find((item) => item.name === "platform_session")!.value;
    await app.inject({
      method: "POST",
      url: "/api/users",
      cookies: { platform_session: cookie },
      payload: { username: "alice", displayName: "爱丽丝", password: "secret-pass" },
    });
    const created = await app.inject({
      method: "POST",
      url: "/api/projects",
      cookies: { platform_session: cookie },
      payload: { name: "请假审批" },
    });
    const code = created.json().project.code as string;
    await app.inject({
      method: "POST",
      url: `/api/projects/${code}/menus`,
      cookies: { platform_session: cookie },
      payload: { name: "请假单" },
    });

    const grant = await app.inject({
      method: "POST",
      url: `/api/projects/${code}/tools`,
      cookies: { platform_session: cookie },
      payload: {
        name: "grant_role",
        arguments: { principalType: "role", principalName: "审批人", menu: "qing-jia-dan", actions: ["访问"] },
      },
    });
    expect(grant.statusCode).toBe(201);

    const assigned = await app.inject({
      method: "POST",
      url: `/api/projects/${code}/tools`,
      cookies: { platform_session: cookie },
      payload: { name: "assign_role", arguments: { role: "审批人", username: "alice" } },
    });
    expect(assigned.statusCode).toBe(201);

    const member = await app.inject({
      method: "POST",
      url: `/api/projects/${code}/tools`,
      cookies: { platform_session: cookie },
      payload: { name: "add_project_member", arguments: { username: "alice", projectAdmin: false } },
    });
    expect(member.statusCode).toBe(201);

    const confirmed = await app.inject({
      method: "POST",
      url: `/api/projects/${code}/tools`,
      cookies: { platform_session: cookie },
      payload: { name: "confirm_solution" },
    });
    expect(confirmed.statusCode).toBe(201);
    expect(confirmed.json().change.added.menus).toEqual([{ code: "qing-jia-dan", name: "请假单", parent_code: null }]);
    expect(confirmed.json().sourceRevision).toMatch(/^sha256:[a-f0-9]{64}$/);

    const built = await app.inject({
      method: "POST",
      url: `/api/projects/${code}/tools`,
      cookies: { platform_session: cookie },
      payload: { name: "build_candidate" },
    });
    expect(built.statusCode).toBe(201);
    expect(built.json()).toEqual({ digest });

    const publish = await app.inject({
      method: "POST",
      url: `/api/projects/${code}/tools`,
      cookies: { platform_session: cookie },
      payload: { name: "confirm_publication" },
    });
    expect(publish.statusCode).toBe(409);
    expect(publish.json()).toEqual({ reason: "默认节点池为空" });

    const revoked = await app.inject({
      method: "POST",
      url: `/api/projects/${code}/tools`,
      cookies: { platform_session: cookie },
      payload: {
        name: "revoke_grant",
        arguments: { principalType: "role", principalName: "审批人", menu: "qing-jia-dan", action: "访问" },
      },
    });
    expect(revoked.statusCode).toBe(201);

    const unassigned = await app.inject({
      method: "POST",
      url: `/api/projects/${code}/tools`,
      cookies: { platform_session: cookie },
      payload: { name: "unassign_role", arguments: { role: "审批人", username: "alice" } },
    });
    expect(unassigned.statusCode).toBe(201);

    const removed = await app.inject({
      method: "POST",
      url: `/api/projects/${code}/tools`,
      cookies: { platform_session: cookie },
      payload: { name: "remove_project_member", arguments: { username: "alice" } },
    });
    expect(removed.statusCode).toBe(201);

    const access = await app.inject({
      method: "GET",
      url: `/api/projects/${code}/grants`,
      cookies: { platform_session: cookie },
    });
    expect(access.json().access.roles).toEqual([{ name: "审批人", members: [] }]);
    expect(access.json().access.grants).toEqual([]);
    const members = await app.inject({
      method: "GET",
      url: `/api/projects/${code}/members`,
      cookies: { platform_session: cookie },
    });
    expect(members.json().members.map((item: { username: string }) => item.username)).toEqual(["admin"]);
  });
});

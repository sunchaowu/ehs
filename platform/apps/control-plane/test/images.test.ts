import { describe, expect, it, vi } from "vitest";
import {
  listServerImages,
  parseDockerImages,
  pruneServerImages,
  removeServerImage,
  type CommandRunner,
} from "../src/images.js";

const imageId = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

describe("server image management", () => {
  it("parses docker image list json and ignores unrelated output", () => {
    const parsed = parseDockerImages(
      [
        JSON.stringify({ ID: "sha256:bbbb", Repository: "registry.internal:5000/ehs/b", Tag: "latest", Digest: "sha256:bbbb", Size: "10MB", CreatedAt: "now" }),
        "warning: something",
        JSON.stringify({ Repository: "registry.internal:5000/ehs/a", Tag: "v1", Digest: "<none>", Size: "20MB" }),
        JSON.stringify({ ID: "sha256:aaaa", Repository: "<none>", Tag: "<none>", Digest: "", Size: "30MB", CreatedAt: "" }),
      ].join("\n"),
    );
    expect(parsed).toEqual([
      { id: "sha256:aaaa", repository: "<none>", tag: "<none>", digest: "", size: "30MB", createdAt: "" },
      { id: "sha256:bbbb", repository: "registry.internal:5000/ehs/b", tag: "latest", digest: "sha256:bbbb", size: "10MB", createdAt: "now" },
    ]);
  });

  it("lists images with digests and truncation disabled", async () => {
    const runner = vi.fn<CommandRunner>(async () => ({
      code: 0,
      stderr: "",
      stdout: [
        JSON.stringify({ ID: imageId, Repository: "registry.internal:5000/ehs/app", Tag: "latest", Digest: "sha256:bbbb", Size: "1GB", CreatedAt: "now" }),
      ].join("\n"),
    }));
    const result = await listServerImages(runner);
    expect(result).toEqual({
      images: [{ id: imageId, repository: "registry.internal:5000/ehs/app", tag: "latest", digest: "sha256:bbbb", size: "1GB", createdAt: "now" }],
    });
    expect(runner).toHaveBeenCalledWith(["image", "ls", "--no-trunc", "--digests", "--format", "{{json .}}"]);
  });

  it("surfaces docker command failures", async () => {
    expect(await listServerImages(async () => ({ code: 1, stdout: "", stderr: "permission denied" }))).toEqual({
      reason: "permission denied",
    });
    expect(await pruneServerImages(async () => ({ code: 1, stdout: "", stderr: "docker unavailable" }))).toEqual({
      reason: "docker unavailable",
    });
  });

  it("removes only valid image ids", async () => {
    const runner = vi.fn<CommandRunner>(async () => ({ code: 0, stdout: "", stderr: "" }));
    expect(await removeServerImage(runner, "not-an-id")).toEqual({ reason: "镜像 ID 无效" });
    expect(runner).not.toHaveBeenCalled();
    expect(await removeServerImage(runner, imageId)).toEqual({ removed: true });
    expect(runner).toHaveBeenCalledWith(["rmi", imageId]);
    expect(await removeServerImage(async () => ({ code: 1, stdout: "", stderr: "image is being used" }), imageId)).toEqual({
      reason: "image is being used",
    });
  });

  it("returns prune output", async () => {
    expect(await pruneServerImages(async () => ({ code: 0, stdout: "Deleted Images:\n1\n", stderr: "" }))).toEqual({
      output: "Deleted Images:\n1",
    });
  });
});

import { describe, expect, it } from "vitest";
import { safeNextPath } from "./auth-forms";
import { cameraPath, cameraUrl, loginForCameraPath, wantsCamera } from "./phone-link";

const ID = "3f2b8c1e-9a4d-4e7b-8f60-1c2d3e4f5a6b";

describe("cameraPath", () => {
  it("is a path on this site that logging in returns to", () => {
    expect(cameraPath(ID)).toBe(`/chat/${ID}?kamera=1`);
    expect(safeNextPath(cameraPath(ID))).toBe(cameraPath(ID));
    const login = new URL(loginForCameraPath(ID), "https://matteo.example");
    expect(login.pathname).toBe("/login");
    expect(safeNextPath(login.searchParams.get("next"))).toBe(cameraPath(ID));
  });

  it.each(["", "abc", "//evil.example", "../settings", `${ID}/../../x`, `${ID}?next=//evil.example`, `${ID}#x`])(
    "refuses %j, which is not a conversation id",
    (id) => {
      expect(() => cameraPath(id)).toThrow();
      expect(() => cameraUrl("https://matteo.example", id)).toThrow();
    }
  );
});

describe("cameraUrl", () => {
  it("uses only the origin of the site address", () => {
    expect(cameraUrl("https://matteo.example", ID)).toBe(`https://matteo.example/chat/${ID}?kamera=1`);
    expect(cameraUrl("http://localhost:3000/some/path?x=1#y", ID)).toBe(`http://localhost:3000/chat/${ID}?kamera=1`);
    expect(cameraUrl("https://user:secret@matteo.example/", ID)).toBe(`https://matteo.example/chat/${ID}?kamera=1`);
  });

  it("refuses an address that is not a web address", () => {
    expect(() => cameraUrl("javascript:alert(1)", ID)).toThrow();
    expect(() => cameraUrl("matteo.example", ID)).toThrow();
  });
});

describe("wantsCamera", () => {
  it("is only the exact flag", () => {
    expect(wantsCamera(new URLSearchParams("kamera=1"))).toBe(true);
    expect(wantsCamera(new URLSearchParams("kamera=0"))).toBe(false);
    expect(wantsCamera(new URLSearchParams(""))).toBe(false);
  });
});

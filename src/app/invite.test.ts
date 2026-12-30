import { describe, expect, it } from "vitest";
import { inviteCode, withoutInvite } from "./invite";

const at = (search: string, hash: string) => ({ pathname: "/", search, hash });

describe("an invite link", () => {
  it("carries its code after the #, or in the query when it was made before", () => {
    expect(inviteCode(at("", "#invite=abc"))).toBe("abc");
    expect(inviteCode(at("?invite=old", ""))).toBe("old");
    expect(inviteCode(at("", "#thesis"))).toBeUndefined();
  });

  it("leaves no code in the address after the sign-in, and keeps the tab that was open", () => {
    expect(withoutInvite(at("", "#invite=abc"))).toBe("/");
    expect(withoutInvite(at("?invite=old", "#thesis"))).toBe("/#thesis");
    expect(withoutInvite(at("", "#thesis"))).toBeNull();
  });
});

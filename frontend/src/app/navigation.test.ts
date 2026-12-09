import { describe, expect, it } from "vitest";
import { parseLocation, serializeNavigation } from "./navigation";

describe("workspace navigation", () => {
  it("round trips the page, project ID, and project center view", () => {
    const navigation = {
      page: 3,
      project: "风电场 / A+B",
      homeView: "archived" as const,
      viewHistory: false,
    };
    const query = serializeNavigation(navigation, "?debug=1");
    expect(new URLSearchParams(query).get("debug")).toBe("1");
    expect(parseLocation(query, "other")).toEqual({
      kind: "workspace",
      navigation,
    });
  });

  it("accepts numeric page indexes and retains historical chart mode", () => {
    expect(parseLocation("?page=2&view=history&history=1", "saved")).toEqual({
      kind: "workspace",
      navigation: {
        page: 2,
        project: "saved",
        homeView: "history",
        viewHistory: true,
      },
    });
  });

  it("defaults unknown values and clears stale route keys", () => {
    const expected = {
      page: 0,
      project: "",
      homeView: "active" as const,
      viewHistory: false,
    };
    expect(parseLocation("?page=9&view=unknown&history=1")).toEqual({
      kind: "workspace",
      navigation: expected,
    });
    expect(
      serializeNavigation(
        expected,
        "?page=charts&project=old&view=history&history=1&keep=yes",
      ),
    ).toBe("keep=yes");
  });

  it("gives legacy snapshot parameters precedence over workspace parameters", () => {
    expect(
      parseLocation(
        "?run=r%2B1&correlation=c%2F2&view=history&page=config&project=3",
      ),
    ).toEqual({
      kind: "snapshot",
      runId: "r+1",
      correlationId: "c/2",
      initialView: "history",
    });
    expect(parseLocation("?run=r")).toEqual({
      kind: "snapshot",
      runId: "r",
      correlationId: "",
      initialView: "monthly",
    });
  });
});

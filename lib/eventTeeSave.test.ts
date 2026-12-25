import { describe, expect, it } from "vitest";
import { resolveTeeIdForEventSave } from "./eventTeeSave";

describe("resolveTeeIdForEventSave", () => {
  it("keeps the previous tee_id when the tee list failed to load", () => {
    const result = resolveTeeIdForEventSave({
      teeId: "tee-1",
      courseId: "course-1",
      loadedTeeIds: [],
      teesLoaded: false,
      courseChanged: false,
      manualTee: false,
      previousTeeId: "tee-1",
    });
    expect(result.teeId).toBe("tee-1");
    expect(result.clearedBecauseMissing).toBe(false);
  });

  it("clears tee_id only when loaded tees prove it is gone", () => {
    const result = resolveTeeIdForEventSave({
      teeId: "tee-missing",
      courseId: "course-1",
      loadedTeeIds: ["tee-1"],
      teesLoaded: true,
      courseChanged: false,
      manualTee: false,
      previousTeeId: "tee-missing",
    });
    expect(result.teeId).toBeNull();
    expect(result.clearedBecauseMissing).toBe(true);
  });
});

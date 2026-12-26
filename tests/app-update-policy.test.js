jest.mock("../models/AppUpdatePolicy", () => ({
  findOne: jest.fn(),
  findOneAndUpdate: jest.fn(),
}));

const AppUpdatePolicy = require("../models/AppUpdatePolicy");
const {
  DEFAULT_UPDATE_MESSAGE,
  DEFAULT_ANDROID_STORE_URL,
  compareVersions,
  isUpdateRequired,
  getAppUpdatePolicy,
  setAppUpdatePolicy,
} = require("../lib/util/appUpdatePolicy");
const {
  getUpdatePolicy,
  updateUpdatePolicy,
} = require("../controllers/app.controller");

const mockDoc = (doc) => {
  AppUpdatePolicy.findOne.mockReturnValue({
    lean: jest.fn().mockResolvedValue(doc),
  });
};

const createRes = () => {
  const res = {
    status: jest.fn(),
    set: jest.fn(),
    send: jest.fn(),
  };
  res.status.mockReturnValue(res);
  return res;
};

beforeEach(() => {
  jest.clearAllMocks();
  mockDoc(null);
});

describe("version comparison", () => {
  it("compares numeric versions and pads missing segments", () => {
    expect(compareVersions("1.0.0", "1.0.1")).toBe(-1);
    expect(compareVersions("1.2", "1.2.0")).toBe(0);
    expect(compareVersions("2.0.0", "1.9.9")).toBe(1);
    expect(compareVersions("1.0.0", "not-a-version")).toBeNull();
  });

  it("only requires an update when forced and the installed version is older", () => {
    expect(
      isUpdateRequired({
        forceUpdate: true,
        minimumVersion: "1.2.0",
        currentVersion: "1.1.9",
      }),
    ).toBe(true);
    expect(
      isUpdateRequired({
        forceUpdate: false,
        minimumVersion: "1.2.0",
        currentVersion: "1.1.9",
      }),
    ).toBe(false);
    expect(
      isUpdateRequired({
        forceUpdate: true,
        minimumVersion: "1.2.0",
        currentVersion: "1.2.0",
      }),
    ).toBe(false);
  });
});

describe("getAppUpdatePolicy", () => {
  it("returns safe defaults before an admin configures a policy", async () => {
    await expect(
      getAppUpdatePolicy({ platform: "android", version: "1.0.0" }),
    ).resolves.toMatchObject({
      force_update: false,
      minimum_version: "",
      update_required: false,
      message: DEFAULT_UPDATE_MESSAGE,
      store_url: DEFAULT_ANDROID_STORE_URL,
      android_store_url: DEFAULT_ANDROID_STORE_URL,
      ios_store_url: "",
      platform: "android",
      current_version: "1.0.0",
    });
  });

  it("forces outdated clients and returns the platform store link", async () => {
    mockDoc({
      force_update: true,
      minimum_version: "1.2.0",
      message: "Please update to keep ordering.",
      android_store_url: "https://play.google.com/store/apps/details?id=test",
      ios_store_url: "https://apps.apple.com/app/id123",
    });

    await expect(
      getAppUpdatePolicy({ platform: "android", version: "1.1.9" }),
    ).resolves.toMatchObject({
      update_required: true,
      message: "Please update to keep ordering.",
      store_url: "https://play.google.com/store/apps/details?id=test",
    });

    await expect(
      getAppUpdatePolicy({ platform: "ios", version: "1.2.0" }),
    ).resolves.toMatchObject({
      update_required: false,
      store_url: "https://apps.apple.com/app/id123",
    });
  });

  it("does not lock clients when the stored minimum version is invalid", async () => {
    mockDoc({ force_update: true, minimum_version: "latest" });
    await expect(
      getAppUpdatePolicy({ platform: "android", version: "1.0.0" }),
    ).resolves.toMatchObject({ update_required: false, minimum_version: "" });
  });
});

describe("setAppUpdatePolicy", () => {
  it("rejects an enabled policy without a valid minimum version", async () => {
    await expect(setAppUpdatePolicy({ force_update: true })).rejects.toMatchObject({
      status: 400,
      message: "minimum_version is required when force_update is enabled.",
    });
    await expect(
      setAppUpdatePolicy({ force_update: true, minimum_version: "1.x" }),
    ).rejects.toMatchObject({ status: 400 });
    expect(AppUpdatePolicy.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("validates message length and store URLs", async () => {
    await expect(
      setAppUpdatePolicy({
        force_update: false,
        message: "x".repeat(301),
      }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      setAppUpdatePolicy({
        force_update: false,
        android_store_url: "play.google.com/store",
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(AppUpdatePolicy.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("upserts the single policy document and returns the saved policy", async () => {
    mockDoc({
      force_update: true,
      minimum_version: "1.2.0",
      message: "Update now.",
      android_store_url: "https://play.google.com/store/apps/details?id=test",
    });

    const policy = await setAppUpdatePolicy({
      force_update: true,
      minimum_version: " 1.2.0 ",
      message: " Update now. ",
      android_store_url: " https://play.google.com/store/apps/details?id=test ",
      updated_by: "admin-1",
    });

    expect(AppUpdatePolicy.findOneAndUpdate).toHaveBeenCalledWith(
      { key: "mobile" },
      {
        $set: {
          force_update: true,
          minimum_version: "1.2.0",
          message: "Update now.",
          android_store_url: "https://play.google.com/store/apps/details?id=test",
          updated_by: "admin-1",
        },
      },
      { upsert: true },
    );
    expect(policy).toMatchObject({ force_update: true, minimum_version: "1.2.0" });
  });
});

describe("app update controller", () => {
  it("serves the policy publicly with no-store caching", async () => {
    const res = createRes();
    await getUpdatePolicy(
      { query: { platform: "android", version: "1.0.0" } },
      res,
      jest.fn(),
    );

    expect(res.set).toHaveBeenCalledWith("Cache-Control", "no-store");
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith(
      expect.objectContaining({ update_required: false, platform: "android" }),
    );
  });

  it("turns policy validation errors into 400 responses", async () => {
    const res = createRes();
    const next = jest.fn();
    await updateUpdatePolicy(
      { body: { force_update: true }, userId: "admin-1" },
      res,
      next,
    );

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.send).toHaveBeenCalledWith({
      message: "minimum_version is required when force_update is enabled.",
    });
    expect(next).not.toHaveBeenCalled();
  });
});

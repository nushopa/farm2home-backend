const {
  normalizePhone,
  phoneVariants,
  detectNetwork,
  looksLikeEmail,
} = require("../lib/util/phone");

describe("normalizePhone", () => {
  it.each([
    "08031234567",
    "0803 123 4567",
    "0803-123-4567",
    "+234 803 123 4567",
    "+2348031234567",
    "2348031234567",
    "002348031234567",
    "+2340803 123 4567",
    "8031234567",
  ])("treats %s as the same Nigerian number", (raw) => {
    const n = normalizePhone(raw);
    expect(n.ok).toBe(true);
    expect(n.value).toBe("+2348031234567");
    expect(n.local).toBe("08031234567");
    expect(n.network).toBe("mtn");
  });

  it.each(["", "   ", null, undefined, "abc", "0800", "12345", "08031234", "0603123456 7", "+234 603 123 4567"])(
    "rejects %p",
    (raw) => {
      expect(normalizePhone(raw).ok).toBe(false);
    },
  );

  it("accepts other countries only with a + country code", () => {
    expect(normalizePhone("+44 7911 123456")).toMatchObject({ ok: true, value: "+447911123456", country: null });
    expect(normalizePhone("07911123456").ok).toBe(false); // looks local, isn't a valid NG mobile
  });
});

describe("detectNetwork", () => {
  it.each([
    ["08031234567", "mtn"],
    ["07025123456", "mtn"],
    ["08021234567", "airtel"],
    ["08051234567", "glo"],
    ["08091234567", "9mobile"],
    ["09011234567", "airtel"],
  ])("%s -> %s", (num, net) => expect(detectNetwork(num)).toBe(net));

  it("returns null for an unknown prefix", () => {
    expect(detectNetwork("07071234567")).toBeNull();
  });
});

describe("phoneVariants / looksLikeEmail", () => {
  it("lists every way an old record might have been saved", () => {
    const v = phoneVariants(normalizePhone("08031234567"));
    expect(v).toEqual(expect.arrayContaining(["+2348031234567", "08031234567", "2348031234567", "8031234567"]));
  });
  it("classifies a login field", () => {
    expect(looksLikeEmail("a@b.com")).toBe(true);
    expect(looksLikeEmail("08031234567")).toBe(false);
  });
});

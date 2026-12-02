jest.mock("../models/Notification", () => ({ create: jest.fn() }));
jest.mock("../lib/util/deliverNotification", () => ({ notifyAdminAction: jest.fn().mockResolvedValue() }));
jest.mock("../lib/util/sendPush", () => ({ sendPushNotification: jest.fn().mockResolvedValue([]) }));
jest.mock("../lib/sendOrderEmail", () => ({ sendOrderConfirmationEmail: jest.fn().mockResolvedValue() }));
jest.mock("../lib/util/orderEmailDetails", () => ({
  buildOrderEmailDetails: jest.fn().mockResolvedValue({
    customer: { first_name: "Ada", last_name: "Okafor", email: "ada@example.com" },
    items: [{ quantity: 1, name: "Yam" }],
    amountPaid: 2500,
    subtotal: 2500,
    deliveryFee: 0,
    serviceFee: 0,
    deliveryMode: "standard",
    deliveryAddress: "Lagos",
  }),
  formatNaira: (value) => `₦${value}`,
}));

const Notification = require("../models/Notification");
const { sendPushNotification } = require("../lib/util/sendPush");
const { notifyOrderPlaced } = require("../lib/util/notifyOrderPlaced");

describe("notifyOrderPlaced", () => {
  beforeEach(() => jest.clearAllMocks());

  it("still sends the customer's transactional push if saving the in-app notice fails", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    Notification.create.mockRejectedValue(new Error("notification store unavailable"));
    const order = { orderID: "order-123", customer_id: "customer-123", amount_paid: 2500, delivery_code: "ABCD" };

    await notifyOrderPlaced(null, order);

    expect(sendPushNotification).toHaveBeenCalledWith(expect.objectContaining({
      userId: "customer-123",
      title: expect.stringContaining("Order placed"),
      kind: "transactional",
      data: expect.objectContaining({
        type: "order-placed",
        orderId: "order-123",
        route: "/order-status/order-123",
      }),
    }));
    console.error.mockRestore();
  });
});

jest.mock("../models/Device", () => ({
  find: jest.fn(),
  deleteMany: jest.fn(),
}));

jest.mock("../lib/firebaseAdmin", () => ({
  messaging: { sendEachForMulticast: jest.fn() },
}));

jest.mock("expo-server-sdk", () => ({
  Expo: class Expo {
    static isExpoPushToken = jest.fn(() => true);
    static lastInstance = null;

    constructor() {
      this.messages = [];
      Expo.lastInstance = this;
    }

    chunkPushNotifications(messages) {
      return [messages];
    }

    async sendPushNotificationsAsync(messages) {
      this.messages.push(...messages);
      return messages.map(() => ({ status: "ok", id: "expo-ticket" }));
    }
  },
}));

const Device = require("../models/Device");
const { messaging } = require("../lib/firebaseAdmin");
const { Expo } = require("expo-server-sdk");
const { sendPushNotification } = require("../lib/util/sendPush");

describe("sendPushNotification", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Device.find.mockResolvedValue([]);
    Device.deleteMany.mockResolvedValue({ deletedCount: 0 });
    messaging.sendEachForMulticast.mockResolvedValue({
      responses: [{ success: true }],
    });
    Expo.lastInstance = null;
  });

  test("keeps native pushes queued for offline devices", async () => {
    Device.find.mockResolvedValue([{ expoPushToken: "ExpoPushToken[test]" }]);

    const result = await sendPushNotification({
      userId: "customer-1",
      title: "Order update",
      body: "Your order is on its way.",
    });

    expect(Device.find).toHaveBeenCalledWith({
      pushEnabled: true,
      userId: "customer-1",
      userModel: "Customer",
    });
    expect(Expo.lastInstance.messages[0]).toMatchObject({
      to: "ExpoPushToken[test]",
      title: "Order update",
      priority: "high",
      ttl: 2419200,
    });
    expect(result).toEqual([{ status: "ok", id: "expo-ticket" }]);
  });

  test("sends FCM web pushes with offline retention and urgent delivery", async () => {
    Device.find.mockResolvedValue([{ webPushToken: "fcm-token" }]);

    const result = await sendPushNotification({
      userId: "customer-1",
      title: "Order update",
      body: "Your order is on its way.",
      data: { orderId: "order-1" },
    });

    expect(messaging.sendEachForMulticast).toHaveBeenCalledWith(
      expect.objectContaining({
        notification: {
          title: "Order update",
          body: "Your order is on its way.",
        },
        data: { orderId: "order-1" },
        webpush: expect.objectContaining({
          headers: { TTL: "2419200", Urgency: "high" },
        }),
      }),
    );
    expect(result).toEqual([{ status: "ok", token: "fcm-token" }]);
  });
});

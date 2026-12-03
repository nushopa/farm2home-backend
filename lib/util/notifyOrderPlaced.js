// lib/util/notifyOrderPlaced.js
const Notification = require("../../models/Notification");
const { notifyAdminAction } = require("./deliverNotification");
const { sendPushNotification } = require("./sendPush");
const { sendOrderConfirmationEmail } = require("../sendOrderEmail");
const { buildOrderEmailDetails, formatNaira } = require("./orderEmailDetails");

async function notifyOrderPlaced(io, order) {
  const orderID = order.orderID;
  let details;
  try {
    details = await buildOrderEmailDetails(order);
  } catch (detailsError) {
    console.error("Failed to build order-placed notification details:", detailsError);
    details = {
      customer: null,
      items: [],
      amountPaid: Number(order.amount_paid) || 0,
      subtotal: Number(order.amount_paid) || 0,
      deliveryFee: Number(order.delivery_fee) || 0,
      serviceFee: 0,
      deliveryMode: order.delivery_mode || "standard",
      deliveryAddress: order.address || {},
    };
  }
  const { customer, items } = details;
  const itemSummary = items
    .map((item) => `${item.quantity}x ${item.name}`)
    .join(", ");
  const summary = itemSummary
    ? `${itemSummary} • Total ${formatNaira(details.amountPaid)} • Delivery code ${order.delivery_code}`
    : `Your order ${orderID} has been placed. Total ${formatNaira(details.amountPaid)}.`;

  const tasks = [
    // admins
    notifyAdminAction(io, {
      category: "order", orderId: orderID,
      title: "A new order has been placed",
      message: `${customer?.first_name || "A customer"} ${customer?.last_name || ""} placed order ${orderID}.`.trim(),
      metadata: { customerId: String(order.customer_id) },
      channels: ["push", "email"],
    }),
    // customer in-app + push
    (async () => {
      let n = null;
      try {
        n = await Notification.create({
        category: "order_placed", orderId: orderID, customer_id: order.customer_id,
        recipient_id: order.customer_id, recipient_model: "Customer", recipient_role: 2001,
        title: "Order confirmed \ud83c\udf89", message: summary,
        metadata: {
          items,
          total: details.amountPaid,
          deliveryCode: order.delivery_code,
        },
        });
      } catch (notificationError) {
        console.error("Failed to save order-placed notification:", notificationError);
      }
      if (io && n) io.to(`customer_${order.customer_id}`).emit("notification", n);
      await sendPushNotification({
        userId: order.customer_id, title: "Order placed! \ud83c\udf89", body: summary,
        data: {
          type: "order-placed",
          orderId: orderID,
          ...(n?._id ? { notificationId: n._id.toString() } : {}),
          route: `/order-status/${encodeURIComponent(orderID)}`,
        },
        kind: "transactional",
      });
    })(),
    // customer email (with prices)
    sendOrderConfirmationEmail({
      customerFirstName:
        order.address?.first_name || customer?.first_name || "Customer",
      customerEmail: order.address?.email || customer?.email,
      orderID,
      deliveryCode: order.delivery_code,
      items,
      subtotal: details.subtotal,
      deliveryFee: details.deliveryFee,
      serviceFee: details.serviceFee,
      amountPaid: details.amountPaid,
      deliveryMode: details.deliveryMode,
      deliveryAddress: details.deliveryAddress,
    }),
  ];

  (await Promise.allSettled(tasks)).forEach((r, i) => {
    if (r.status === "rejected") console.error(`notifyOrderPlaced task ${i} failed:`, r.reason);
  });
}
module.exports = { notifyOrderPlaced };

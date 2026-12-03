const Order = require("../models/Order");
const Product = require("../models/Product");
const Customer = require("../models/Customer");
const { sendEmail } = require("../lib/util/sendEmail");
const Chat = require("../models/Chat");
const {
  notifyAdminAction,
  notifyUser,
} = require("../lib/util/deliverNotification");
const { notifyOrderStatus } = require("./order.controller");
const { sendDetailedOrderAssignedEmail } = require("../lib/sendAssignmentEmail");
const { authMiddleware } = require("../middleware/authMiddleware");

const MARKET_REP_STATUSES = {
  Processing: {
    title: "Order is being processed",
    body: "We've started processing your order.",
  },
  "ready for pickup": {
    title: "Order ready for pickup",
    body: "Your order is packed and ready for pickup by the rider.",
  },
  Shipped: {
    title: "Your order has been shipped",
    body: "Your order is on its way to you.",
  },
  Delivered: {
    title: "Order delivered",
    body: "Your order has arrived. Enjoy!",
  },
};

const hasMarketRepInformation = (rep) => [
  rep?.first_name, rep?.last_name, rep?.email, rep?.phone_number,
  rep?.city, rep?.address, rep?.state, rep?.id_type, rep?.date_of_birth,
  rep?.proof_Of_Identity,
].every((value) => String(value || "").trim().length > 0);
const STATUS_FLOW = Object.keys(MARKET_REP_STATUSES);
const LOCKED_STATUSES = ["Confirmed", "Completed"];


async function assignDistributor(io, req, res) {
  const { orderID, distributorID } = req.body;

  if (!orderID || !distributorID) {
    return res
      .status(400)
      .json({ message: "OrderID and distributorID are required." });
  }
  if (!/^[a-f\d]{24}$/i.test(String(distributorID))) {
    return res.status(400).json({ message: "Invalid market representative ID." });
  }

  try {
    const order = await Order.findOne({ orderID });
    if (!order) return res.status(404).json({ message: "Order not found." });

    const distributor = await Customer.findById(distributorID);
    if (!distributor || distributor.role !== 6000) {
      return res
        .status(400)
        .json({ message: "Invalid distributor. Must be a customer with role 6000." });
    }

    if (distributor.status !== "approved" || distributor.profile_completed !== true || !hasMarketRepInformation(distributor)) {
      return res.status(409).json({
        message: "This market representative must submit all required information and be approved before assignment.",
      });
    }

    if (
      order.distributor_assigned &&
      order.distributor_assigned.toString() === distributorID
    ) {
      return res
        .status(200)
        .json({ message: "Distributor already assigned.", order });
    }

    if (order.distributor_assigned) {
      return res.status(409).json({
        message: "A market representative is already assigned. Unassign them before assigning another.",
      });
    }

    const assignedOrder = await Order.findOneAndUpdate(
      { _id: order._id, distributor_assigned: null },
      { $set: { distributor_assigned: distributorID } },
      { new: true },
    ).populate("distributor_assigned");
    if (!assignedOrder) {
      return res.status(409).json({ message: "The order assignment changed. Refresh and try again." });
    }
    await notifyUser(io, distributor, {
      category: "order_assigned",
      orderId: orderID,
      title: "New order assigned to you 📦",
      message: `Order ${orderID} has been assigned to you for pickup.`,
      channels: ["push"],
    });
    try {
      await sendDetailedOrderAssignedEmail(assignedOrder, distributor, "market representative");
    } catch (emailError) {
      console.error("Failed to email market rep order details:", emailError);
    }
    try {
      if (order.customer_id) {
        const customer = await Customer.findById(order.customer_id);
        if (customer) await notifyUser(io, customer, {
          category: "market_rep_assigned",
          orderId: orderID,
          title: "A market representative was assigned to your order",
          message: `${distributor.first_name} ${distributor.last_name} will prepare your order.`,
          metadata: {
            marketRepId: String(distributor._id),
            marketRepName: `${distributor.first_name} ${distributor.last_name}`.trim(),
            route: `/order-status/${encodeURIComponent(orderID)}`,
          },
          channels: ["push", "email"],
        });
      }
    } catch (notifyErr) {
      console.error("Failed to notify customer about market rep assignment:", notifyErr);
    }
    await notifyAdminAction(io, {
      category: "order_assigned",
      orderId: orderID,
      title: "Market rep assigned to order",
      message: `Order ${orderID} was assigned to ${distributor.first_name} ${distributor.last_name}.`,
      metadata: { distributorId: String(distributorID) },
      channels: ["push", "email"],
    });

    return res
      .status(200)
      .json({ message: "Distributor assigned successfully", order: assignedOrder });
  } catch (error) {
    console.error("Error assigning distributor:", error);
    res.status(500).json({
      message: "An unknown error occurred while assigning the distributor.",
    });
  }
}

async function unassignDistributor(io, req, res) {
  const { orderID, distributorID } = req.body;

  if (!orderID) {
    return res.status(400).json({ message: "orderID is required." });
  }

  try {
    const order = await Order.findOne({ orderID });

    if (!order) {
      return res.status(404).json({ message: "Order not found." });
    }

    if (!order.distributor_assigned) {
      return res
        .status(400)
        .json({ message: "No distributor is assigned to this order." });
    }

    const previousDistributorId = order.distributor_assigned;
    if (distributorID && String(previousDistributorId) !== String(distributorID)) {
      return res.status(409).json({ message: "The assigned market representative changed. Refresh and try again." });
    }
    const updatedOrder = await Order.findOneAndUpdate(
      { _id: order._id, distributor_assigned: previousDistributorId },
      { $set: { distributor_assigned: null } },
      { new: true },
    );
    if (!updatedOrder) return res.status(409).json({ message: "The order assignment changed. Refresh and try again." });

    // --- Push notification to the (former) distributor (transactional) ---
    try {
      const distributor = await Customer.findById(previousDistributorId);
      if (distributor) {
        await notifyUser(io, distributor, {
          category: "order_unassigned",
          orderId: orderID,
          title: "Order unassigned",
          message: `Order ${orderID} is no longer assigned to you.`,
          channels: ["push", "email"],
        });
      } else {
        console.warn(
          `Cannot email distributor-unassigned notification: ${previousDistributorId} not found.`,
        );
      }
    } catch (emailErr) {
      console.error("Failed to notify former market representative:", emailErr);
    }
    try {
      if (order.customer_id) {
        const customer = await Customer.findById(order.customer_id);
        if (customer) await notifyUser(io, customer, {
          category: "order_processing",
          orderId: orderID,
          title: "Your order is being reassigned",
          message: "We're assigning a new market representative to prepare your order.",
          metadata: { route: `/order-status/${encodeURIComponent(orderID)}` },
          channels: ["push", "email"],
        });
      }
    } catch (notifyErr) {
      console.error("Failed to notify customer about market rep unassignment:", notifyErr);
    }

    res
      .status(200)
      .json({ message: "Distributor unassigned successfully", order: updatedOrder });
  } catch (error) {
    console.error("Error unassigning distributor:", error);
    res.status(500).json({
      message: "An unknown error occurred while unassigning the distributor.",
    });
  }
}

async function getAssignedDistributor(req, res) {
  const { orderID } = req.params;

  try {
    const order = await Order.findOne({ orderID }).populate(
      "distributor_assigned"
    );

    if (!order) {
      return res.status(404).json({ message: "Order not found." });
    }

    if (!order.distributor_assigned) {
      return res
        .status(200)
        .json({ message: "No distributor assigned.", distributor: null });
    }

    res.status(200).json({ distributor: order.distributor_assigned });
  } catch (error) {
    console.error("Error retrieving assigned distributor:", error);
    res.status(500).json({
      message:
        "An unknown error occurred while fetching the assigned distributor.",
    });
  }
}

async function getAssignedOrderForDistributor(req, res) {
  const { distributorID } = req.params;
  if (!/^[a-f\d]{24}$/i.test(String(distributorID))) {
    return res.status(400).json({ message: "Invalid market representative ID." });
  }
  try {
    const order = await Order.findOne({ distributor_assigned: distributorID })
      .populate("customer_id")
      .populate("distributor_assigned")
      .sort({ createdAt: -1 });
    return res.status(200).json({ order: order || null });
  } catch (error) {
    console.error("Error retrieving market representative assignment:", error);
    return res.status(500).json({ message: "Could not load the assigned order." });
  }
}

async function getOrdersByDistributor(req, res, next) {
  const { distributorID } = req.params;

  try {
    const orders = await Order.find({ distributor_assigned: distributorID })
      .populate("customer_id")
      .populate("distributor_assigned");

    if (orders.length === 0) {
      return res
        .status(204)
        .json({ message: "No orders found for this distributor." });
    }

    res.status(200).json({ orders });
  } catch (error) {
    console.error("Error retrieving orders for distributor:", error);
    res.status(500).json({
      message: "An unknown error occurred while fetching the orders.",
    });
  }
}

async function confirmDeliveryCode(io, req, res) {
  const { orderID, delivery_code } = req.body;

  if (!orderID || !delivery_code) {
    return res
      .status(400)
      .json({ message: "orderID and Delivery Code are required." });
  }

  try{
    const order = await Order.findOneAndUpdate(
      { orderID, delivery_code }, 
      { status: "Confirmed" },  
      { new: true }              
    );
    if (!order) {
      return res.
      status(404)
      .json({ message: "Order not found or invalid delivery code." });
    }

    try {
      await notifyOrderStatus(io, order, "Confirmed", {
        title: "Delivery confirmed",
        body: "The delivery code was confirmed and the order is complete.",
      });
    } catch (notifyErr) {
      console.error("Failed to notify delivery-confirmation recipients:", notifyErr);
    }

     // Return only relevant fields to avoid exposing sensitive data
    return res.status(200).json({
      message: "Delivery code confirmed. Order status updated.",
      order: {
        orderID: order.orderID,
        status: order.status
      }
    });

  }catch (error) {
    console.error("Error confirming delivery code:", error);
    res.status(500).json({
      message: "An unknown error occurred while confirming the delivery code.",
    });
  }
}

 async function updateOrderStatusByMarketRep (io, req, res) {
  authMiddleware(req, res, async () => {
    try {
      const { userId, role } = req;
      const { orderID, status } = req.body;

      if (role !== 6000) {
        return res.status(403).json({ success: false, message: "Only market representatives can do this." });
      }
      if (!orderID || !MARKET_REP_STATUSES[status]) {
        return res.status(400).json({
          success: false,
          message: `Status must be one of: ${STATUS_FLOW.join(", ")}`,
        });
      }

      const order = await Order.findOne({ orderID });
      if (!order) {
        return res.status(404).json({ success: false, message: "Order not found." });
      }
      if (String(order.distributor_assigned) !== String(userId)) {
        return res.status(403).json({ success: false, message: "This order is not assigned to you." });
      }
      if (LOCKED_STATUSES.includes(order.status)) {
        return res.status(400).json({ success: false, message: "This order is already complete." });
      }

      const currentIdx = STATUS_FLOW.findIndex(
        (s) => s.toLowerCase() === String(order.status || "").toLowerCase(),
      );
      if (currentIdx !== -1 && STATUS_FLOW.indexOf(status) <= currentIdx) {
        return res.status(400).json({
          success: false,
          message: `Order is already "${order.status}". Status can only move forward.`,
        });
      }

      order.status = status;
      await order.save();

      try {
        await notifyOrderStatus(io, order, status, MARKET_REP_STATUSES[status]);
      } catch (notifyErr) {
        console.error("Failed to notify order-status recipients:", notifyErr);
      }

      return res.status(200).json({
        success: true,
        message: `Order marked as ${status}`,
        data: { orderID: order.orderID, status: order.status },
      });
    } catch (error) {
      console.error("updateOrderStatusByMarketRep error:", error);
      return res.status(500).json({ success: false, message: "Could not update order status." });
    }
  });
};

module.exports = {
  assignDistributor,
  unassignDistributor,
  getAssignedDistributor,
  getAssignedOrderForDistributor,
  getOrdersByDistributor,
  confirmDeliveryCode,
  updateOrderStatusByMarketRep
};

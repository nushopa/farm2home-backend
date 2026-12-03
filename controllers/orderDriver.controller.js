const Order = require("../models/Order");
const Driver = require("../models/Driver");
const Customer = require("../models/Customer");
const { notifyAdminAction, notifyUser } = require("../lib/util/deliverNotification");
const { sendDetailedOrderAssignedEmail } = require("../lib/sendAssignmentEmail");

const hasDriverInformation = (driver) => [
  driver?.firstName, driver?.lastName, driver?.email, driver?.phoneNumber,
  driver?.dateOfBirth, driver?.address, driver?.workCity, driver?.vehicleType,
  driver?.proofOfIdentity, driver?.licenseFile,
].every((value) => String(value || "").trim().length > 0);

async function assignDriver(io, req, res) {
  const { orderID, driverID } = req.body;
  try {
    if (!orderID || !driverID) {
      return res.status(400).json({ message: "orderID and driverID are required." });
    }
    if (!/^[a-f\d]{24}$/i.test(String(driverID))) {
      return res.status(400).json({ message: "Invalid rider ID." });
    }
    // Find the order by orderID
    const order = await Order.findOne({ orderID });
    if (!order) {
      return res.status(404).json({ message: "Order not found." });
    }

    const driver = await Driver.findById(driverID);
    if (!driver) return res.status(404).json({ message: "Driver not found." });
    if (driver.status !== true || driver.review !== true || !hasDriverInformation(driver)) {
      return res.status(409).json({
        message: "This rider must submit all required information and be approved before assignment.",
      });
    }

    // Check if a driver is already assigned
    if (order.driver_assigned) {
      return res.status(400).json({
        message:
          "A driver is already assigned. Unassign first before reassigning.",
      });
    }

    const assignedOrder = await Order.findOneAndUpdate(
      { _id: order._id, driver_assigned: null },
      { $set: { driver_assigned: driverID, status: "driver assigned" } },
      { new: true },
    ).populate("driver_assigned");
    if (!assignedOrder) {
      return res.status(409).json({ message: "The rider assignment changed. Refresh and try again." });
    }

    await notifyUser(io, driver, {
      userModel: "Drivers",
      category: "order_assigned",
      orderId: orderID,
      title: "New delivery assigned to you 🚴",
      message: `Order ${orderID} has been assigned to you for delivery.`,
      channels: ["push"],
    });
    try {
      await sendDetailedOrderAssignedEmail(assignedOrder, driver, "rider");
    } catch (emailError) {
      console.error("Failed to email rider order details:", emailError);
    }
    await notifyAdminAction(io, {
      category: "order_assigned",
      orderId: orderID,
      title: "Rider assigned to order",
      message: `Order ${orderID} was assigned to rider ${driver.firstName} ${driver.lastName}.`,
      metadata: { driverId: String(driverID) },
      channels: ["push", "email"],
    });

    try {
      if (order.customer_id) {
        const customer = await Customer.findById(order.customer_id);
        if (customer) {
          await notifyUser(io, customer, {
            category: "rider_assigned",
            orderId: order.orderID,
            title: "A rider was assigned to your order 🚴",
            message: `${driver.firstName} ${driver.lastName} will deliver your order.`,
            metadata: {
              riderId: String(driver._id),
              riderName: `${driver.firstName} ${driver.lastName}`.trim(),
              route: `/order-status/${encodeURIComponent(order.orderID)}`,
            },
            channels: ["push", "email"],
          });
        } else {
          console.warn(
            `Cannot notify customer about rider assignment: ${order.customer_id} not found.`,
          );
        }
      }
    } catch (notifyErr) {
      console.error("Failed to notify customer about rider assignment:", notifyErr);
    }

    res.status(200).json({
      message: "Driver assigned successfully",
      order: assignedOrder,
    });
  } catch (error) {
    console.error("Error assigning driver:", error);
    res.status(500).json({
      message: "An unknown error occurred while assigning the driver.",
    });
  }
}
async function unassignDriver(io, req, res) {
  const { orderID, driverID } = req.body;

  try {
    if (!orderID) return res.status(400).json({ message: "orderID is required." });
    if (driverID && !/^[a-f\d]{24}$/i.test(String(driverID))) {
      return res.status(400).json({ message: "Invalid rider ID." });
    }
    // Find the order by orderID
    const order = await Order.findOne({ orderID });

    if (!order) {
      return res.status(404).json({ message: "Order not found." });
    }

    if (!order.driver_assigned) {
      return res
        .status(400)
        .json({ message: "No driver is assigned to this order." });
    }

    const previousDriverId = order.driver_assigned;
    if (driverID && String(previousDriverId) !== String(driverID)) {
      return res.status(409).json({ message: "The assigned rider changed. Refresh and try again." });
    }
    const updatedOrder = await Order.findOneAndUpdate(
      { _id: order._id, driver_assigned: previousDriverId },
      {
        $set: {
          driver_assigned: null,
          ...(order.status === "driver assigned" ? { status: "ready for pickup" } : {}),
        },
      },
      { new: true },
    );
    if (!updatedOrder) return res.status(409).json({ message: "The rider assignment changed. Refresh and try again." });

    try {
      const driver = await Driver.findById(previousDriverId);
      if (driver) {
        await notifyUser(io, driver, {
          userModel: "Drivers",
          category: "order_unassigned",
          orderId: orderID,
          title: "Delivery unassigned",
          message: `Order ${orderID} is no longer assigned to you.`,
          channels: ["push", "email"],
        });
      } else {
        console.warn(
          `Cannot notify former driver about unassignment: ${previousDriverId} not found.`,
        );
      }
    } catch (notifyErr) {
      console.error("Failed to notify former driver about unassignment:", notifyErr);
    }

    try {
      if (order.customer_id) {
        const customer = await Customer.findById(order.customer_id);
        if (customer) {
          await notifyUser(io, customer, {
            category: "rider_unassigned",
            orderId: order.orderID,
            title: "Delivery reassignment in progress",
            message: "Your rider assignment changed — we're finding you a new one now.",
            metadata: { route: `/order-status/${encodeURIComponent(order.orderID)}` },
            channels: ["push", "email"],
          });
        } else {
          console.warn(
            `Cannot notify customer about rider unassignment: ${order.customer_id} not found.`,
          );
        }
      }
    } catch (notifyErr) {
      console.error("Failed to notify customer about rider unassignment:", notifyErr);
    }

    res.status(200).json({ message: "Driver unassigned successfully", order: updatedOrder });
  } catch (error) {
    console.error("Error unassigning driver:", error);
    res.status(500).json({
      message: "An unknown error occurred while unassigning the driver.",
    });
  }
}

async function getAssignedDriver(req, res) {
  const { orderID } = req.params;

  try {
    // Find the order by orderID
    const order = await Order.findOne({ orderID }).populate("driver_assigned");

    if (!order) {
      return res.status(404).json({ message: "Order not found." });
    }

    if (!order.driver_assigned) {
      return res
        .status(200)
        .json({ message: "No driver assigned.", driver: null });
    }

    res.status(200).json({ driver: order.driver_assigned });
  } catch (error) {
    console.error("Error retrieving assigned driver:", error);
    res.status(500).json({
      message: "An unknown error occurred while fetching the assigned driver.",
    });
  }
}

async function getOrdersByDriver(req, res, next) {
  const { driverID } = req.params;

  try {
    // Find orders where the distributor_assigned matches the given distributorID
    const orders = await Order.find({ driver_assigned: driverID })
      .populate("customer_id")
      .populate("driver_assigned");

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

module.exports = {
  assignDriver,
  getOrdersByDriver,
  getAssignedDriver,
  unassignDriver,
};

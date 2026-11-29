const { emitAdminNotification } = require("../lib/util/adminNotifications");
const Contact = require("../models/Contact");
const Notification = require("../models/Notification");
const { emailRole } = require("../lib/util/deliverNotification");

async function sendMessage(io, req, res, next) {
  try {
    const { fullname, email, message } = req.body;

    if (!fullname || !email || !message)
      return res.status(422).send({ message: "All fields are required!" });

    const saved = await Contact.create({
      fullname,
      email,
      message,
    });
    const notification = await Notification.create({
      title: "message from support portal",
      category: "support-portal",
      message: message,
    });
    await emailRole(5000, {
      title: notification.title,
      message: `${fullname} (${email}) sent a support message: ${message}`,
    });
    // Tell the signed-in admins (only the new notification, not the whole table)
    emitAdminNotification(io, notification);

    if (saved) return res.status(200).send({ message: "Message sent!" });
    else return res.status(400).send({ message: "Unable to send message!" });
  } catch (error) {
    next(error);
  }
}

// Controller to get all contacts
async function getAllContacts(req, res, next) {
  const { page = 1, limit = 20 } = req.query; // Default to page 1 and limit of 20
  const skip = (page - 1) * limit;

  try {
    const contacts = await Contact.find()
      .sort({ createdAt: -1 }) // Sort by newest messages first
      .skip(skip)
      .limit(parseInt(limit));

    const totalItems = await Contact.countDocuments(); // Total number of contacts

    res.status(200).send({
      contacts,
      totalItems,
      currentPage: parseInt(page),
      totalPages: Math.ceil(totalItems / limit),
    });
  } catch (error) {
    next(error);
  }
}

module.exports = { sendMessage, getAllContacts };

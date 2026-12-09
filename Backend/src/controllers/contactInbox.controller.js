
"use strict";

const contactInboxService = require("../services/contactInbox.service");

const noStore = (res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
};

const listContactMessages = async (req, res, next) => {
  try {
    const result = await contactInboxService.listContactMessages(req.contactMessageQuery);
    noStore(res);
    return res.status(200).json({
      success: true,
      message: "Contact messages retrieved successfully.",
      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

const getContactMessage = async (req, res, next) => {
  try {
    const message = await contactInboxService.getContactMessageById(req.contactMessageId);
    if (!message) {
      return res.status(404).json({ success: false, message: "Contact message not found." });
    }
    noStore(res);
    return res.status(200).json({
      success: true,
      message: "Contact message retrieved successfully.",
      data: { contactMessage: message },
    });
  } catch (error) {
    return next(error);
  }
};

const updateContactMessageStatus = async (req, res, next) => {
  try {
    const message = await contactInboxService.updateContactMessageStatus(
      req.contactMessageId,
      req.contactMessageStatus
    );
    if (!message) {
      return res.status(404).json({ success: false, message: "Contact message not found." });
    }
    noStore(res);
    return res.status(200).json({
      success: true,
      message: "Contact message status updated successfully.",
      data: { contactMessage: message },
    });
  } catch (error) {
    return next(error);
  }
};

const getUnreadCount = async (req, res, next) => {
  try {
    const unreadCount = await contactInboxService.getUnreadContactMessageCount();
    noStore(res);
    return res.status(200).json({
      success: true,
      message: "Unread contact message count retrieved successfully.",
      data: { unreadCount },
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  listContactMessages,
  getContactMessage,
  updateContactMessageStatus,
  getUnreadCount,
};

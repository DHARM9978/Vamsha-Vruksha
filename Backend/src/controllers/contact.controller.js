"use strict";

const contactService = require("../services/contact.service");

const submitContactMessage = async (req, res, next) => {
  try {
    const result = await contactService.createContactMessage(req.body);

    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");

    return res.status(201).json({
      success: true,
      message: "Your contact message has been saved successfully.",
      data: {
        messageId: result.messageId,
      },
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  submitContactMessage,
};
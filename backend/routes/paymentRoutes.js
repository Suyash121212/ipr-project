const express = require('express');
const Razorpay = require('razorpay');
const crypto = require('crypto');

const router = express.Router();

// Initialise Razorpay once at startup
let razorpay;
if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_SECRET) {
  try {
    razorpay = new Razorpay({
      key_id:     process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_SECRET,
    });
  } catch {
    // Will be caught per-request below
  }
}

// POST /api/payments/order
router.post('/order', async (req, res) => {
  try {
    if (!razorpay) {
      return res.status(500).json({ success: false, message: 'Payment service not configured.' });
    }

    const { amount } = req.body;

    if (!amount || isNaN(amount) || amount <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid amount.' });
    }

    const order = await razorpay.orders.create({
      amount:          Math.round(amount * 100), // paise
      currency:        'INR',
      receipt:         `receipt_${Date.now()}`,
      payment_capture: 1,
    });

    res.json({
      success: true,
      order,
      key_id: process.env.RAZORPAY_KEY_ID,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.error?.description || 'Failed to create payment order.',
    });
  }
});

// POST /api/payments/verify
router.post('/verify', (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ success: false, message: 'Missing required parameters.' });
    }

    const expectedSign = crypto
      .createHmac('sha256', process.env.RAZORPAY_SECRET)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');

    if (razorpay_signature === expectedSign) {
      return res.json({
        success: true,
        message: 'Payment verified successfully',
        orderId:   razorpay_order_id,
        paymentId: razorpay_payment_id,
      });
    }

    return res.status(400).json({ success: false, message: 'Invalid payment signature.' });
  } catch {
    res.status(500).json({ success: false, message: 'Error verifying payment.' });
  }
});

module.exports = router;

import assert from "node:assert/strict";
import test from "node:test";
import {
  adminOrderEventTemplate,
  customerOrderEventTemplate,
  ORDER_EVENT_COPY,
} from "../src/utils/emailTemplate.js";
import {
  getOrderNotificationEvent,
  sendOrderEmails,
} from "../src/utils/orderNotification.js";

const createOrder = () => ({
  _id: "order-123",
  orderNumber: "AURV-1234",
  customer: { name: "Aurelia Customer", email: "customer@example.test" },
  orderItems: [{
    product: { name: "Silk blouse", images: [] },
    variant: { color: "Ivory", size: "M" },
    quantity: 2,
    sellingPrice: 1200,
    totalPrice: 2400,
  }],
  deliveryAddress: {
    fullName: "Aurelia Customer",
    phone: "+91 98765 43210",
    address: "12 Garden Road",
    city: "Mumbai",
    state: "Maharashtra",
    pincode: "400001",
  },
  subTotal: 2400,
  deliveryCharges: 0,
  totalAmount: 2400,
  paymentMethod: "RAZORPAY",
  paymentStatus: "PAID",
  razorpayPaymentId: "pay_example123",
  status: "SHIPPED",
  createdAt: new Date("2026-10-20T10:00:00.000Z"),
});

const withEmailConfig = (t) => {
  const previousAdminEmail = process.env.ADMIN_EMAIL;
  const previousFrontendUrl = process.env.FRONTEND_URL;
  process.env.ADMIN_EMAIL = "admin@example.test";
  process.env.FRONTEND_URL = "https://aureve.example.test";
  t.after(() => {
    if (previousAdminEmail === undefined) delete process.env.ADMIN_EMAIL;
    else process.env.ADMIN_EMAIL = previousAdminEmail;
    if (previousFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = previousFrontendUrl;
  });
};

test("order events send separate admin and customer templates with complete order data", async (t) => {
  withEmailConfig(t);
  const order = createOrder();
  const sent = [];

  await sendOrderEmails(order._id, {
    eventKey: "ORDER_SHIPPED",
    loadOrderFn: async () => order,
    sendEmailFn: async (message) => {
      sent.push(message);
      return { success: true };
    },
  });

  assert.equal(sent.length, 2);
  const adminMessage = sent.find((message) => message.type === "adminOrderEvent");
  const customerMessage = sent.find((message) => message.type === "customerOrderEvent");
  assert.equal(adminMessage.to, "admin@example.test");
  assert.equal(customerMessage.to, "customer@example.test");
  assert.notEqual(adminMessage.type, customerMessage.type);
  assert.match(adminMessage.subject, /Order shipped/);
  assert.match(customerMessage.subject, /on its way/);
  assert.equal(adminMessage.data.items[0].quantity, 2);
  assert.equal(adminMessage.data.items[0].lineTotal, 2400);
  assert.equal(adminMessage.data.paymentMethodLabel, "Online payment");
  assert.equal(adminMessage.data.shippingAddress.city, "Mumbai");
  assert.equal(adminMessage.data.statusLabel, "SHIPPED");
  assert.equal(adminMessage.data.paymentReference, "pay_example123");

  const adminHtml = adminOrderEventTemplate(adminMessage.data);
  const customerHtml = customerOrderEventTemplate(customerMessage.data);
  assert.notEqual(adminHtml, customerHtml);
  assert.match(adminHtml, /admin@example\.test|customer@example\.test/);
  assert.match(adminHtml, /Open admin orders/);
  assert.match(customerHtml, /A U R E V E/);
  assert.match(customerHtml, /View order details/);
  assert.match(customerHtml, /Silk blouse/);
  assert.match(customerHtml, /Qty 2/);
});

test("recipient flags support the existing online-payment confirmation flow without duplicate placed mail", async (t) => {
  withEmailConfig(t);
  const sent = [];
  const sendEmailFn = async (message) => {
    sent.push(message);
    return { success: true };
  };

  await sendOrderEmails("order-123", {
    eventKey: "ORDER_PLACED",
    notifyAdmin: true,
    notifyCustomer: false,
    loadOrderFn: async () => createOrder(),
    sendEmailFn,
  });
  await sendOrderEmails("order-123", {
    eventKey: "ORDER_PLACED",
    notifyAdmin: false,
    notifyCustomer: true,
    loadOrderFn: async () => createOrder(),
    sendEmailFn,
  });

  assert.equal(sent.length, 2);
  assert.deepEqual(sent.map((message) => message.to).sort(), ["admin@example.test", "customer@example.test"]);
});

test("an admin delivery failure does not prevent attempting the customer email", async (t) => {
  withEmailConfig(t);
  const attempted = [];

  await sendOrderEmails("order-123", {
    loadOrderFn: async () => createOrder(),
    sendEmailFn: async (message) => {
      attempted.push(message.to);
      if (message.to === "admin@example.test") throw new Error("admin transport unavailable");
      return { success: true };
    },
  });

  assert.deepEqual(attempted.sort(), ["admin@example.test", "customer@example.test"]);
});

test("a customer delivery failure does not prevent attempting the admin email", async (t) => {
  withEmailConfig(t);
  const attempted = [];

  await sendOrderEmails("order-123", {
    loadOrderFn: async () => createOrder(),
    sendEmailFn: async (message) => {
      attempted.push(message.to);
      if (message.to === "customer@example.test") return { success: false, message: "mailbox unavailable" };
      return { success: true };
    },
  });

  assert.deepEqual(attempted.sort(), ["admin@example.test", "customer@example.test"]);
});

test("cancellation and return reasons are included safely in both email templates", async (t) => {
  withEmailConfig(t);
  const order = {
    ...createOrder(),
    cancellationReason: "Changed my mind <script>",
    returnReason: "Size did not fit <script>",
  };

  for (const [eventKey, expectedReason] of [
    ["ORDER_CANCELLED", order.cancellationReason],
    ["RETURN_REQUESTED", order.returnReason],
  ]) {
    const sent = [];
    await sendOrderEmails(order._id, {
      eventKey,
      loadOrderFn: async () => order,
      sendEmailFn: async (message) => {
        sent.push(message);
        return { success: true };
      },
    });

    assert.equal(sent.length, 2);
    assert.equal(sent[0].data.reason, expectedReason);
    for (const message of sent) {
      const render = message.type === "adminOrderEvent" ? adminOrderEventTemplate : customerOrderEventTemplate;
      assert.match(render(message.data), /&lt;script&gt;/);
      assert.doesNotMatch(render(message.data), /<script>/);
    }
  }
});

test("every currently supported lifecycle event has distinct templates and reaches both recipients", async (t) => {
  withEmailConfig(t);
  const supportedEvents = [
    "ORDER_PLACED",
    "ORDER_CONFIRMED",
    "ORDER_PROCESSING",
    "ORDER_SHIPPED",
    "ORDER_DELIVERED",
    "ORDER_CANCELLED",
    "RETURN_REQUESTED",
    "RETURN_APPROVED",
    "RETURN_REJECTED",
  ];

  assert.deepEqual(Object.keys(ORDER_EVENT_COPY).sort(), supportedEvents.sort());
  const deliveries = [];
  for (const eventKey of supportedEvents) {
    const data = { ...createOrder(), eventKey, statusLabel: "CURRENT STATUS", items: [] };
    const adminHtml = adminOrderEventTemplate(data);
    const customerHtml = customerOrderEventTemplate(data);
    assert.match(adminHtml, new RegExp(ORDER_EVENT_COPY[eventKey].adminTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(customerHtml, new RegExp(ORDER_EVENT_COPY[eventKey].customerTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.notEqual(adminHtml, customerHtml);

    await sendOrderEmails("order-123", {
      eventKey,
      loadOrderFn: async () => createOrder(),
      sendEmailFn: async (message) => {
        deliveries.push(message);
        return { success: true };
      },
    });
  }

  assert.equal(deliveries.length, supportedEvents.length * 2);
  for (const eventKey of supportedEvents) {
    const eventDeliveries = deliveries.filter((message) => message.data.eventKey === eventKey);
    assert.deepEqual(eventDeliveries.map((message) => message.type).sort(), ["adminOrderEvent", "customerOrderEvent"]);
  }

  assert.equal("OUT_FOR_DELIVERY" in ORDER_EVENT_COPY, false);
  assert.equal("REFUND_INITIATED" in ORDER_EVENT_COPY, false);
  assert.equal("REFUND_COMPLETED" in ORDER_EVENT_COPY, false);
});

test("existing status mapping skips unchanged statuses and unsupported statuses", () => {
  assert.equal(getOrderNotificationEvent("CONFIRMED", "PLACED"), "ORDER_CONFIRMED");
  assert.equal(getOrderNotificationEvent("PACKED", "CONFIRMED"), "ORDER_PROCESSING");
  assert.equal(getOrderNotificationEvent("SHIPPED", "PACKED"), "ORDER_SHIPPED");
  assert.equal(getOrderNotificationEvent("DELIVERED", "SHIPPED"), "ORDER_DELIVERED");
  assert.equal(getOrderNotificationEvent("CANCELLED", "PLACED"), "ORDER_CANCELLED");
  assert.equal(getOrderNotificationEvent("PACKED", "PACKED"), null);
  assert.equal(getOrderNotificationEvent("RETURNED", "RETURN_REQUESTED"), null);
  assert.equal(getOrderNotificationEvent("OUT_FOR_DELIVERY", "SHIPPED"), null);
});

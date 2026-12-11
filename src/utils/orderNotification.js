import { Order } from "../models/order.model.js";
import { sendEmail } from "./emailSend.js";
import { ORDER_EVENT_COPY } from "./emailTemplate.js";

const ORDER_STATUS_EVENTS = Object.freeze({
  CONFIRMED: "ORDER_CONFIRMED",
  PACKED: "ORDER_PROCESSING",
  SHIPPED: "ORDER_SHIPPED",
  DELIVERED: "ORDER_DELIVERED",
  CANCELLED: "ORDER_CANCELLED",
});

export const getOrderNotificationEvent = (status, previousStatus) => (
  previousStatus === status ? null : ORDER_STATUS_EVENTS[status] || null
);

const formatPaymentMethod = (method) => ({
  COD: "Cash on delivery",
  RAZORPAY: "Online payment",
  UPI: "UPI",
  CARD: "Card",
  NETBANKING: "Net banking",
}[method] || method || "Not specified");

const formatStatus = (status) => String(status || "UNKNOWN").replaceAll("_", " ");

const formatReason = (order, eventKey) => {
  if (eventKey === "ORDER_CANCELLED") return order.cancellationReason || "";
  if (eventKey.startsWith("RETURN_")) {
    return order.returnDecisionReason || order.returnReason || "";
  }
  return "";
};

export const sendOrderEmails = async (
  orderId,
  {
    eventKey = "ORDER_PLACED",
    notifyAdmin = true,
    notifyCustomer = true,
    sendEmailFn = sendEmail,
    loadOrderFn = (id) => Order.findById(id)
      .populate("customer", "name email")
      .populate({
        path: "orderItems",
        populate: [
          { path: "product", select: "name images coverImage" },
          { path: "variant", select: "color size coverImage images" },
        ],
      })
      .lean(),
  } = {},
) => {
  try {
    if (!ORDER_EVENT_COPY[eventKey]) {
      console.error("Order email notification skipped: unsupported event.", { eventKey });
      return;
    }

    const order = await loadOrderFn(orderId);

    if (!order) {
      console.error("Order email notification skipped: order not found.", { eventKey });
      return;
    }

    const adminEmail = process.env.ADMIN_EMAIL?.trim();
    const customerEmail = order.customer?.email?.trim();
    const frontendUrl = process.env.FRONTEND_URL?.trim().replace(/\/+$/, "");
    const shippingAddress = order.deliveryAddress || {};
    const data = {
      eventKey,
      customerName: shippingAddress.fullName || order.customer?.name || "Customer",
      customerEmail: customerEmail || "",
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      items: (order.orderItems || []).map((item) => ({
        productName: item.product?.name || "AUREVE product",
        quantity: item.quantity,
        image: item.variant?.coverImage || item.variant?.images?.[0] || item.product?.coverImage || item.product?.images?.[0] || "",
        variant: [item.variant?.color, item.variant?.size].filter(Boolean).join(" · "),
        unitPrice: item.sellingPrice,
        lineTotal: item.totalPrice,
      })),
      subTotal: order.subTotal,
      deliveryCharges: order.deliveryCharges,
      totalAmount: order.totalAmount,
      paymentMethod: order.paymentMethod,
      paymentMethodLabel: formatPaymentMethod(order.paymentMethod),
      paymentStatus: order.paymentStatus || "PENDING",
      paymentReference: order.razorpayPaymentId || "",
      status: order.status,
      statusLabel: formatStatus(order.status),
      shippingAddress,
      reason: formatReason(order, eventKey),
      createdAtLabel: order.createdAt
        ? new Date(order.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })
        : "Unavailable",
      customerOrderUrl: frontendUrl ? `${frontendUrl}/orders/${order._id}` : "",
      adminOrderUrl: frontendUrl ? `${frontendUrl}/admin/orders` : "",
    };

    const copy = ORDER_EVENT_COPY[eventKey];
    const deliveries = [];
    if (notifyAdmin && adminEmail) {
      deliveries.push({
        audience: "admin",
        to: adminEmail,
        type: "adminOrderEvent",
        subject: `${copy.label}: ${order.orderNumber}`,
      });
    } else if (notifyAdmin) {
      console.error("Admin order email skipped: ADMIN_EMAIL is not configured.", { eventKey, orderNumber: order.orderNumber });
    }

    if (notifyCustomer && customerEmail) {
      deliveries.push({
        audience: "customer",
        to: customerEmail,
        type: "customerOrderEvent",
        subject: `${copy.subject} · ${order.orderNumber}`,
      });
    } else if (notifyCustomer) {
      console.error("Customer order email skipped: customer email is not configured.", { eventKey, orderNumber: order.orderNumber });
    }

    const results = await Promise.allSettled(deliveries.map(async (delivery) => {
      const result = await sendEmailFn({
        to: delivery.to,
        subject: delivery.subject,
        type: delivery.type,
        data,
      });
      if (!result?.success) throw new Error("Email transport reported a failed delivery.");
      return result;
    }));

    results.forEach((result, index) => {
      if (result.status === "rejected") {
        console.error("Order email delivery failed.", {
          audience: deliveries[index].audience,
          eventKey,
          orderNumber: order.orderNumber,
          error: result.reason?.message || "Unknown delivery error",
        });
      }
    });
  } catch (error) {
    console.error("Order email notification failed.", {
      eventKey,
      error: error?.message || "Unknown notification error",
    });
  }
};

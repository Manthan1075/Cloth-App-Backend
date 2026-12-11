const buttonStyle = `
  display:inline-block;
  background:#2563eb;
  color:#ffffff;
  text-decoration:none;
  padding:12px 24px;
  border-radius:6px;
  font-weight:bold;
`;

export const emailVerificationOTPTemplate = ({ otp }) => `
  <div style="margin:0;background:#f7f5f1;padding:32px 12px;font-family:Arial,sans-serif;color:#25221e">
    <div style="max-width:560px;margin:auto;background:#fff;border:1px solid #ebe6de;border-radius:18px;overflow:hidden">
      <div style="padding:28px 30px;background:#29251f;color:#fff;text-align:center">
        <div style="font-size:12px;letter-spacing:4px;color:#d5b27c">A U R E V E</div>
        <h1 style="font-family:Georgia,serif;font-weight:400;margin:18px 0 0;font-size:26px">Your email verification code</h1>
      </div>
      <div style="padding:30px;text-align:center">
        <p style="margin:0 0 20px;color:#514b43;font-size:15px;line-height:1.7">Use this code to verify your email address and continue to your AUREVE account.</p>
        <div style="display:inline-block;padding:15px 24px;border:1px solid #e8dfd1;border-radius:12px;background:#faf8f4;color:#29251f;font-size:32px;font-weight:700;letter-spacing:10px">${escapeEmailHtml(otp)}</div>
        <p style="margin:22px 0 10px;color:#81796e;font-size:14px">This code expires in <strong>5 minutes</strong>.</p>
        <p style="margin:0;color:#9a5142;font-size:12px;line-height:1.6">For your security, never share this code. AUREVE will never ask you to disclose it.</p>
      </div>
      <div style="padding:16px 24px;background:#faf9f7;color:#888;font-size:11px;text-align:center">AUREVE · Thoughtfully made, beautifully yours</div>
    </div>
  </div>`;

export const orderPlacedTemplate = ({ customerName, orderId, orderNumber, items = [], totalAmount, paymentMethod }) => {
  const itemRows = items.map((item) => `<tr>
    <td style="padding:14px 10px;border-bottom:1px solid #eee;width:68px">${item.image ? `<img src="${item.image}" alt="" width="56" height="68" style="display:block;object-fit:cover;border-radius:8px"/>` : ""}</td>
    <td style="padding:14px 10px;border-bottom:1px solid #eee"><strong>${item.productName}</strong><div style="color:#777;font-size:12px;margin-top:4px">${item.variant || ""} · Qty ${item.quantity}</div></td>
    <td style="padding:14px 10px;border-bottom:1px solid #eee;text-align:right;white-space:nowrap">₹${Number(item.price || 0).toLocaleString("en-IN")}</td>
  </tr>`).join("");
  return `<div style="margin:0;background:#f7f5f1;padding:32px 12px;font-family:Arial,sans-serif;color:#25221e"><div style="max-width:620px;margin:auto;background:#fff;border:1px solid #ebe6de;border-radius:18px;overflow:hidden">
    <div style="padding:30px 32px;background:#29251f;color:#fff"><div style="font-size:12px;letter-spacing:4px;color:#d5b27c">A U R E V E</div><h1 style="font-family:Georgia,serif;font-weight:400;margin:18px 0 8px;font-size:27px">${customerName ? `Thank you, ${customerName}` : "Your order is confirmed"}</h1><div style="color:#e7e0d5;font-size:14px">We’re preparing your order with care.</div></div>
    <div style="padding:28px 32px"><div style="font-size:13px;color:#777">ORDER NUMBER</div><div style="font-size:17px;font-weight:bold;margin:5px 0 22px">${orderNumber || orderId}</div><table role="presentation" style="width:100%;border-collapse:collapse"><tbody>${itemRows}</tbody></table>
    <table role="presentation" style="width:100%;margin-top:18px;font-size:14px"><tr><td style="padding:6px 0;color:#777">Payment</td><td style="text-align:right">${paymentMethod === "RAZORPAY" ? "Paid online" : "Cash on delivery"}</td></tr><tr><td style="padding:12px 0;border-top:1px solid #ddd;font-weight:bold">Order total</td><td style="padding:12px 0;border-top:1px solid #ddd;text-align:right;font-size:18px;font-weight:bold">₹${Number(totalAmount || 0).toLocaleString("en-IN")}</td></tr></table>
    <div style="text-align:center;padding:24px 0 12px"><a href="${process.env.FRONTEND_URL}/orders/${orderId}" style="${buttonStyle};background:#a7793d;border-radius:24px">View order details</a></div></div><div style="padding:18px 32px;background:#faf9f7;color:#888;font-size:11px;text-align:center">Aureve · Thoughtfully made, beautifully yours</div></div></div>`;
};

export const adminOrderPlacedTemplate = ({ customerName, orderId, orderNumber, items = [], totalAmount, paymentMethod }) => {
  const rows = items.map((item) => `<tr><td style="padding:12px;border-bottom:1px solid #eee">${item.image ? `<img src="${item.image}" width="54" height="64" style="object-fit:cover;border-radius:7px" alt=""/>` : ""}</td><td style="padding:12px;border-bottom:1px solid #eee"><strong>${item.productName}</strong><div style="color:#777;font-size:12px">${item.variant || ""} · Qty ${item.quantity}</div></td><td style="padding:12px;text-align:right;border-bottom:1px solid #eee">₹${Number(item.price || 0).toLocaleString("en-IN")}</td></tr>`).join("");
  return `<div style="background:#f5f3ef;padding:28px;font-family:Arial,sans-serif;color:#28241f"><div style="max-width:640px;margin:auto;background:#fff;border:1px solid #e8e2d8;border-radius:16px;overflow:hidden"><div style="background:#29251f;padding:26px 30px;color:white"><div style="letter-spacing:4px;color:#d5b27c;font-size:12px">A U R E V E · ADMIN</div><h1 style="font:400 26px Georgia,serif;margin:16px 0 4px">New order received</h1><p style="color:#e7e0d5;margin:0">Order ${orderNumber || orderId} is ready for processing.</p></div><div style="padding:26px 30px"><p><b>Customer:</b> ${customerName || "Customer"}</p><p><b>Order reference:</b> ${orderNumber || orderId}</p><table style="width:100%;border-collapse:collapse"><tbody>${rows}</tbody></table><p style="margin-top:22px"><b>Payment:</b> ${paymentMethod === "RAZORPAY" ? "Online payment" : "Cash on delivery"}</p><p style="font-size:19px"><b>Order total: ₹${Number(totalAmount || 0).toLocaleString("en-IN")}</b></p><a href="${process.env.FRONTEND_URL}/admin/orders" style="${buttonStyle};background:#a7793d;border-radius:22px">Open order management</a></div></div></div>`;
};

export const ORDER_EVENT_COPY = Object.freeze({
  ORDER_PLACED: {
    label: "Order placed",
    subject: "Your order has been received",
    customerTitle: "A beautiful choice, received.",
    customerMessage: "Your AUREVE order is in. We’ll keep you updated as it moves through preparation and delivery.",
    adminTitle: "New order placed",
    adminMessage: "A customer order has been created and is ready for review.",
  },
  ORDER_CONFIRMED: {
    label: "Order confirmed",
    subject: "Your AUREVE order is confirmed",
    customerTitle: "Your order is confirmed.",
    customerMessage: "We’ve confirmed your order and are preparing the next step.",
    adminTitle: "Order confirmed",
    adminMessage: "The order has been confirmed and inventory has been reserved.",
  },
  ORDER_PROCESSING: {
    label: "Order processing",
    subject: "Your AUREVE order is being prepared",
    customerTitle: "We’re preparing your order.",
    customerMessage: "Your pieces are being packed with care and will be on their way soon.",
    adminTitle: "Order packed for dispatch",
    adminMessage: "The order has moved to the packed stage and is ready for dispatch.",
  },
  ORDER_SHIPPED: {
    label: "Order shipped",
    subject: "Your AUREVE order is on its way",
    customerTitle: "Your order is on its way.",
    customerMessage: "Your order has shipped. You can follow its latest status from your order details.",
    adminTitle: "Order shipped",
    adminMessage: "The order has been marked as shipped.",
  },
  ORDER_DELIVERED: {
    label: "Order delivered",
    subject: "Your AUREVE order has been delivered",
    customerTitle: "Delivered, with care.",
    customerMessage: "Your AUREVE order has been marked as delivered. We hope you love every piece.",
    adminTitle: "Order delivered",
    adminMessage: "The order has been marked as delivered.",
  },
  ORDER_CANCELLED: {
    label: "Order cancelled",
    subject: "An AUREVE order was cancelled",
    customerTitle: "Your order was cancelled.",
    customerMessage: "The order has been cancelled. Contact our team if you need help with what happens next.",
    adminTitle: "Order cancelled",
    adminMessage: "The order was cancelled and any deducted stock has been restored.",
  },
  RETURN_REQUESTED: {
    label: "Return requested",
    subject: "Your AUREVE return request is received",
    customerTitle: "Your return request is with us.",
    customerMessage: "We’ve received your return request. Our team will review it and update you.",
    adminTitle: "Return requested",
    adminMessage: "A customer has requested a return for this delivered order.",
  },
  RETURN_APPROVED: {
    label: "Return approved",
    subject: "Your AUREVE return has been approved",
    customerTitle: "Your return is approved.",
    customerMessage: "Your return has been approved. This update refers to the return decision; refund processing is not part of the current order workflow.",
    adminTitle: "Return approved",
    adminMessage: "The return was approved and the returned items were restored to stock.",
  },
  RETURN_REJECTED: {
    label: "Return rejected",
    subject: "An AUREVE return request was declined",
    customerTitle: "An update on your return.",
    customerMessage: "We’re unable to approve this return request. Please contact our support team if you have questions.",
    adminTitle: "Return rejected",
    adminMessage: "The return request was rejected. Stock remains assigned to the order.",
  },
});

const escapeEmailHtml = (value = "") => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
})[character]);

const emailMoney = (value) => `₹${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const safeEmailImage = (value) => {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value)) return "";
  return escapeEmailHtml(value);
};

const renderOrderItemRows = (items = []) => items.map((item) => {
  const image = safeEmailImage(item.image);
  return `<tr>
    <td style="padding:12px 8px;border-bottom:1px solid #eee;width:58px">${image ? `<img src="${image}" width="48" height="58" alt="" style="display:block;width:48px;height:58px;object-fit:cover;border-radius:6px;border:0"/>` : ""}</td>
    <td style="padding:12px 8px;border-bottom:1px solid #eee;color:#29251f;font-size:13px"><strong>${escapeEmailHtml(item.productName || "AUREVE product")}</strong><div style="margin-top:4px;color:#81796e;font-size:11px">${escapeEmailHtml(item.variant || "")} · Qty ${escapeEmailHtml(item.quantity)}</div></td>
    <td style="padding:12px 8px;border-bottom:1px solid #eee;text-align:right;white-space:nowrap;color:#29251f;font-size:13px">${emailMoney(item.lineTotal)}</td>
  </tr>`;
}).join("");

const renderAddress = (address = {}) => [
  address.fullName,
  address.address,
  [address.city, address.state, address.pincode].filter(Boolean).join(", "),
  address.phone,
].filter(Boolean).map(escapeEmailHtml).join("<br/>" ) || "Shipping address unavailable";

const renderOrderSummary = (data) => `<table role="presentation" style="width:100%;border-collapse:collapse;font-family:Arial,sans-serif;font-size:13px">
  <tr><td style="padding:6px 0;color:#81796e">Subtotal</td><td style="padding:6px 0;text-align:right">${emailMoney(data.subTotal)}</td></tr>
  <tr><td style="padding:6px 0;color:#81796e">Delivery</td><td style="padding:6px 0;text-align:right">${emailMoney(data.deliveryCharges)}</td></tr>
  <tr><td style="padding:12px 0;border-top:1px solid #ddd;font-weight:bold">Order total</td><td style="padding:12px 0;border-top:1px solid #ddd;text-align:right;font-size:16px;font-weight:bold">${emailMoney(data.totalAmount)}</td></tr>
  <tr><td style="padding:6px 0;color:#81796e">Payment</td><td style="padding:6px 0;text-align:right">${escapeEmailHtml(data.paymentMethodLabel)} · ${escapeEmailHtml(data.paymentStatus || "PENDING")}</td></tr>
  ${data.paymentReference ? `<tr><td style="padding:6px 0;color:#81796e">Payment reference</td><td style="padding:6px 0;text-align:right">${escapeEmailHtml(data.paymentReference)}</td></tr>` : ""}
</table>`;

export const adminOrderEventTemplate = (data) => {
  const copy = ORDER_EVENT_COPY[data.eventKey] || ORDER_EVENT_COPY.ORDER_PLACED;
  const reason = data.reason ? `<div style="margin-top:16px;padding:12px 14px;background:#faf6ef;border-left:3px solid #bd965c;font-size:13px;line-height:1.6"><strong>Reason / note</strong><br/>${escapeEmailHtml(data.reason)}</div>` : "";
  const dashboardLink = data.adminOrderUrl
    ? `<a href="${escapeEmailHtml(data.adminOrderUrl)}" style="display:inline-block;margin-top:20px;padding:12px 20px;background:#29251f;color:#fff;text-decoration:none;font-size:12px;font-weight:bold;border-radius:3px">Open admin orders</a>`
    : "";

  return `<div style="margin:0;padding:24px 10px;background:#f4f2ee;font-family:Arial,sans-serif;color:#29251f">
    <div style="width:100%;max-width:660px;margin:0 auto;background:#fff;border:1px solid #e7e1d8">
      <div style="padding:24px 26px;background:#29251f;color:#fff"><div style="font-size:11px;letter-spacing:3px;color:#d5b27c">AUREVE · ADMIN</div><h1 style="margin:14px 0 6px;font-family:Georgia,serif;font-size:24px;font-weight:normal">${escapeEmailHtml(copy.adminTitle)}</h1><div style="font-size:13px;line-height:1.6;color:#e9e2d8">${escapeEmailHtml(copy.adminMessage)}</div></div>
      <div style="padding:22px 26px">
        <table role="presentation" style="width:100%;border-collapse:collapse;font-size:13px"><tr><td style="padding:5px 0;color:#81796e">Order</td><td style="padding:5px 0;text-align:right;font-weight:bold">${escapeEmailHtml(data.orderNumber)} · ${escapeEmailHtml(data.orderId)}</td></tr><tr><td style="padding:5px 0;color:#81796e">Current status</td><td style="padding:5px 0;text-align:right;font-weight:bold">${escapeEmailHtml(data.statusLabel)}</td></tr></table>
        <div style="margin-top:18px;padding:14px;background:#faf9f7;font-size:13px;line-height:1.7"><strong>Customer</strong><br/>${escapeEmailHtml(data.customerName)}<br/><a href="mailto:${escapeEmailHtml(data.customerEmail)}" style="color:#7a5a32">${escapeEmailHtml(data.customerEmail || "Email unavailable")}</a></div>
        <h2 style="margin:22px 0 8px;font-size:14px">Order items</h2><table role="presentation" style="width:100%;border-collapse:collapse"><tbody>${renderOrderItemRows(data.items)}</tbody></table>
        <div style="margin-top:16px">${renderOrderSummary(data)}</div>
        <h2 style="margin:22px 0 8px;font-size:14px">Shipping address</h2><div style="font-size:13px;line-height:1.7;color:#514b43">${renderAddress(data.shippingAddress)}</div>
        ${reason}${dashboardLink}
      </div>
      <div style="padding:14px 26px;background:#faf9f7;color:#928b80;font-size:10px;text-align:center">Order notification · AUREVE</div>
    </div>
  </div>`;
};

export const customerOrderEventTemplate = (data) => {
  const copy = ORDER_EVENT_COPY[data.eventKey] || ORDER_EVENT_COPY.ORDER_PLACED;
  const reason = data.reason ? `<div style="margin-top:18px;padding:14px 16px;background:#fbf7ef;border:1px solid #eee4d4;font-size:13px;line-height:1.6"><strong style="color:#7c5a31">Additional information</strong><br/>${escapeEmailHtml(data.reason)}</div>` : "";
  const orderLink = data.customerOrderUrl
    ? `<div style="padding:22px 0 8px;text-align:center"><a href="${escapeEmailHtml(data.customerOrderUrl)}" style="display:inline-block;padding:13px 24px;background:#a7793d;color:#fff;text-decoration:none;font-size:12px;letter-spacing:1px;text-transform:uppercase;border-radius:24px">View order details</a></div>`
    : "";

  return `<div style="margin:0;padding:24px 10px;background:#f7f5f1;font-family:Arial,sans-serif;color:#29251f">
    <div style="width:100%;max-width:620px;margin:0 auto;background:#fff;border:1px solid #ebe6de">
      <div style="padding:30px 26px;background:#29251f;color:#fff;text-align:center"><div style="font-size:12px;letter-spacing:5px;color:#d5b27c">A U R E V E</div><h1 style="margin:20px 0 10px;font-family:Georgia,serif;font-size:27px;font-weight:normal;line-height:1.25">${escapeEmailHtml(copy.customerTitle)}</h1><div style="font-size:14px;line-height:1.7;color:#e7e0d5">${escapeEmailHtml(copy.customerMessage)}</div></div>
      <div style="padding:24px 26px">
        <p style="margin:0 0 5px;color:#81796e;font-size:10px;letter-spacing:2px;text-transform:uppercase">Order reference</p><p style="margin:0 0 18px;font-size:16px;font-weight:bold">${escapeEmailHtml(data.orderNumber)}</p>
        <div style="padding:12px 14px;background:#f8f5ef;border:1px solid #eee7dc;font-size:12px;line-height:1.7"><strong>Current status:</strong> ${escapeEmailHtml(data.statusLabel)}<br/><strong>Placed:</strong> ${escapeEmailHtml(data.createdAtLabel)}</div>
        <h2 style="margin:22px 0 8px;font-size:14px">Your pieces</h2><table role="presentation" style="width:100%;border-collapse:collapse"><tbody>${renderOrderItemRows(data.items)}</tbody></table>
        <div style="margin-top:16px">${renderOrderSummary(data)}</div>
        <h2 style="margin:22px 0 8px;font-size:14px">Shipping to</h2><div style="font-size:13px;line-height:1.7;color:#514b43">${renderAddress(data.shippingAddress)}</div>
        ${reason}${orderLink}
      </div>
      <div style="padding:18px 22px;background:#faf9f7;color:#888;font-size:11px;line-height:1.6;text-align:center">AUREVE · Thoughtfully made, beautifully yours<br/>This is an automated order update for ${escapeEmailHtml(data.customerEmail)}.</div>
    </div>
  </div>`;
};

export const orderCanceledTemplate = ({
  customerName,
  orderId,
  items = [],
}) => {
  return `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:20px;border:1px solid #e5e7eb;border-radius:10px;">
      
      <h2 style="color:#dc2626;">Order Cancelled</h2>

      <p>An order has been cancelled.</p>

      <hr />

      <h3>Order Details</h3>

      <p><strong>Customer:</strong> ${customerName}</p>
      <p><strong>Order ID:</strong> ${orderId}</p>

      <p><strong>Items:</strong></p>

      <ul>
        ${items
          .map(
            (item) => `
              <li>
                ${item.productName} × ${item.quantity}
              </li>
            `,
          )
          .join("")}
      </ul>

      <p><strong>Total Items:</strong> ${items.length}</p>

      <br />

      <a
        href="${process.env.FRONTEND_URL}/admin/orders/${orderId}"
        style="${buttonStyle};background:#dc2626;"
      >
        View Order
      </a>

    </div>
  `;
};

export const forgetPassTemplate = ({ redirectUrl }) => {
  return `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:20px;border:1px solid #e5e7eb;border-radius:10px;">
      
      <h2 style="color:#2563eb;"> Reset Password</h2>

      <p>
        We received a request to reset your password.
      </p>

      <p>
        Click the button below to create a new password.
      </p>

      <a
        href="${redirectUrl}"
        style="${buttonStyle}"
      >
        Reset Password
      </a>
    </div>
  `;
};

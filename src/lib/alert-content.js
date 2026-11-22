const labels = {
  ORDER_PROBLEM: "Order complaint",
  ORDER_CREATED: "Order",
  ORDER_STATUS: "Order",
  DELIVERY_ASSIGNED: "Delivery",
  DELIVERY_STATUS: "Delivery",
  MESSAGE: "Message",
  REVIEW: "Review",
  USER_COMPLAINT: "User complaint",
  WEBSITE_FAILURE: "Website issue",
  SECURITY_ALERT: "Security warning",
};

export function notificationSummary({
  type,
  title,
  body,
  entityId,
  details,
  now = new Date(),
}) {
  const category = labels[type] || "Account update";
  const orderEvent = [
    "ORDER_CREATED",
    "ORDER_STATUS",
    "DELIVERY_ASSIGNED",
    "DELIVERY_STATUS",
  ].includes(type);
  return {
    category,
    severity:
      details?.severity ||
      (["WEBSITE_FAILURE", "SECURITY_ALERT"].includes(type)
        ? "Attention required"
        : "Information"),
    summary:
      details?.summary ||
      (orderEvent
        ? body
        : type === "MESSAGE"
          ? "A new message is available in your website conversation. Message content is kept private."
          : `${title}. Sign in to see the full details.`),
    reference: details?.reference || entityId,
    status: details?.status || "",
    action:
      details?.action || "Open the update on ABAROVIA to review the details.",
    occurredAt: now.toISOString(),
  };
}

export function complaintSummary(context, { actorId, eventKey, title }) {
  const event = eventKey.split(":")[0];
  const actor =
    actorId === context.sub.order.buyerId
      ? "buyer"
      : actorId === context.sub.sellerId
        ? "seller"
        : actorId === context.providerId
          ? "logistics provider"
          : "administrator";
  const messages = {
    "case-open": [
      `The ${actor} opened an order problem report.`,
      "Review the complaint and request any information needed from the buyer, seller or logistics provider.",
    ],
    "case-withdraw": [
      "The buyer withdrew this order complaint. The report is now closed. This is an order update, not a website failure or security incident.",
      "No new complaint review is required. Open the case if you need to check its history.",
    ],
    "case-reply": [
      `The ${actor} added a response to an existing order complaint. The response text remains private.`,
      "Open the case and check whether a response or decision is needed.",
    ],
    "case-evidence": [
      `The ${actor} added private evidence to an order complaint. No document is attached to this email.`,
      "Sign in and review the evidence in the protected case page.",
    ],
    "case-review": [
      "An administrator updated the complaint review. A review finding does not itself issue a refund or release funds.",
      "Open the case to read the decision and check any remaining response or financial action.",
    ],
  };
  const [summary, action] = messages[event] || [
    title,
    "Open the order complaint to review the update.",
  ];
  const simulation = context.sub.order.paymentEnvironment === "SIMULATION";
  const problem = {
    NOT_RECEIVED: "Order not received",
    DAMAGED: "Damaged items",
    WRONG_PRODUCT: "Wrong product delivered",
    MISSING_ITEMS: "Missing items",
    QUALITY: "Product quality concern",
    OTHER: "Other order concern",
  }[context.row.problemType];
  return {
    summary:
      (simulation ? "TEST ORDER — no real money is collected. " : "") +
      summary +
      (problem ? ` Reported issue: ${problem}.` : ""),
    severity: event === "case-withdraw" ? "Information" : "Attention required",
    action,
    status:
      event === "case-withdraw"
        ? "Closed — withdrawn by buyer"
        : String(context.row.status || "Open").replaceAll("_", " "),
    reference: `Order ${context.sub.orderId}; complaint ${context.row.id}`,
  };
}

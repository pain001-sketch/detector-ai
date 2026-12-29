
const HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store"
};

const CREDIT_PACKAGES = {
  small: {
    credits: 10,
    amount: 249,
    name: "Detector AI - 10 Extra Checks"
  },
  large: {
    credits: 25,
    amount: 499,
    name: "Detector AI - 25 Extra Checks"
  }
};

const DONATIONS = {
  "3": 300,
  "5": 500,
  "10": 1000
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: HEADERS
  });
}

export async function onRequestPost({ request, env }) {
  try {
    if (!env.STRIPE_SECRET_KEY) {
      return json({
        success: false,
        error: "Payments are temporarily unavailable."
      }, 503);
    }

    const url = new URL(request.url);

    if (url.hostname !== "detectorai.pages.dev") {
      return json({
        success: false,
        error: "Invalid website."
      }, 403);
    }

    const origin = request.headers.get("Origin");

    if (origin && origin !== url.origin) {
      return json({
        success: false,
        error: "Invalid request origin."
      }, 403);
    }

    const data = await request.json();

    if (!data || typeof data !== "object") {
      return json({
        success: false,
        error: "Invalid request."
      }, 400);
    }

    let amount;
    let productName;
    let metadata = {};

    if (data.type === "credits") {
      const selected = CREDIT_PACKAGES[data.package];

      if (!selected) {
        return json({
          success: false,
          error: "Invalid credit package."
        }, 400);
      }

      amount = selected.amount;
      productName = selected.name;

      metadata = {
        order_type: "credits",
        credits: String(selected.credits)
      };

    } else if (data.type === "donation") {
      const selectedAmount = String(data.amount);

      if (!Object.hasOwn(DONATIONS, selectedAmount)) {
        return json({
          success: false,
          error: "Invalid donation amount."
        }, 400);
      }

      amount = DONATIONS[selectedAmount];
      productName = `Detector AI - €${selectedAmount} Donation`;

      metadata = {
        order_type: "donation"
      };

    } else {
      return json({
        success: false,
        error: "Invalid payment type."
      }, 400);
    }

    const stripeData = new URLSearchParams();

    stripeData.set("mode", "payment");
    stripeData.set(
      "success_url",
      `${url.origin}/?payment=success&session_id={CHECKOUT_SESSION_ID}`
    );
    stripeData.set(
      "cancel_url",
      `${url.origin}/?payment=cancelled`
    );

    stripeData.set("line_items[0][price_data][currency]", "eur");
    stripeData.set(
      "line_items[0][price_data][unit_amount]",
      String(amount)
    );
    stripeData.set(
      "line_items[0][price_data][product_data][name]",
      productName
    );
    stripeData.set("line_items[0][quantity]", "1");

    for (const [key, value] of Object.entries(metadata)) {
      stripeData.set(`metadata[${key}]`, value);
      stripeData.set(
        `payment_intent_data[metadata][${key}]`,
        value
      );
    }

    const stripeResponse = await fetch(
      "https://api.stripe.com/v1/checkout/sessions",
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${env.STRIPE_SECRET_KEY}`,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: stripeData
      }
    );

    const session = await stripeResponse.json();

    if (!stripeResponse.ok || !session.url) {
      return json({
        success: false,
        error: "Stripe could not create the checkout session."
      }, 502);
    }

    return json({
      success: true,
      checkout_url: session.url
    });

  } catch {
    return json({
      success: false,
      error: "Unable to start checkout. Please try again."
    }, 500);
  }
}

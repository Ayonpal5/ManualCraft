process.env.NETLIFY = "true";

const serverless = require("serverless-http");
const app = require("../../server");

const appHandler = serverless(app);

exports.handler = (event, context) => {
  const headers = event.headers || {};
  const clientIpHeader = Object.entries(headers)
    .find(([name]) => name.toLowerCase() === "x-nf-client-connection-ip")?.[1];
  const clientIp = context?.ip || (typeof clientIpHeader === "string" ? clientIpHeader : undefined);
  const identity = event.requestContext?.identity || {};

  return appHandler({
    ...event,
    requestContext: {
      ...event.requestContext,
      identity: {
        ...identity,
        sourceIp: identity.sourceIp || clientIp
      }
    }
  }, context);
};

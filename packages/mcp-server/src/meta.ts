/**
 * Server identity. Kept separate from index.ts so tests can assert on it
 * without spawning a transport.
 */
export const SERVER_NAME = 'hkma-mcp' as const;
export const SERVER_VERSION = '0.1.0' as const;

export const SERVER_INSTRUCTIONS = `Hong Kong banking data from official public sources (HKMA Open API).

Use this server for questions about Hong Kong banks: where to find an ATM,
branch or self-service banking point (hk_find_bank_location), and current HIBOR
and HKD interest rates (hk_get_interest_rates). hk_server_info lists the data
sources and how fresh each one is.

This server cannot check whether a bank or website is legitimate or a scam, and
it has no bank hotline or phone-number data; do not claim otherwise.

Every figure carries an "as_of" date. Report it to the user rather than
implying a value is current — some HKMA series lag by weeks. This server never
has access to a user's bank account, credentials, or balances, and it does not
read files; it reads only published data.`;

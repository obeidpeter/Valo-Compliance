// Only the registered mobile URL and exact file reviewed for the four employment guides
// may use the Commission's main host. No URL from user input or from a receipt is returned.
export function manualLabourRetrievalUrl(signedUrl: string, pin: string | undefined) {
  return signedUrl === "https://m.nipc.gov.ng/assets/resources/labour-act/labour-act.pdf" &&
    pin === "ee8bf3aa6607d6322327b51cc882f139d3e9a3c5bff9243b360dc122daae3eb6"
    ? "https://nipc.gov.ng/assets/resources/labour-act/labour-act.pdf"
    : undefined;
}

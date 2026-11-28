// A redirect response must be processed by the same MSAL client before any
// other Microsoft operation reads accounts or begins another interaction.
let key = ''
let clientPromise = null
let redirectPromise = null

export function microsoftClient(config, create) {
  const nextKey = JSON.stringify(config)
  if (key !== nextKey) {
    key = nextKey
    redirectPromise = null
    clientPromise = Promise.resolve().then(() => create(config))
  }
  return clientPromise
}

export async function microsoftRedirectResult(config, create) {
  const client = await microsoftClient(config, create)
  if (!redirectPromise) {
    redirectPromise = client.handleRedirectPromise().catch(error => {
      redirectPromise = null
      throw error
    })
  }
  return { client, result: await redirectPromise }
}

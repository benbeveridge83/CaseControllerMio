import { Component } from 'react'

export default class SignatureWorkspaceBoundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return <section className="mio-sign mio-sign-card">
      <h2>E-signatures</h2>
      <p role="alert" className="mio-sign-error">Mio could not open E-signatures. Reload this page to try again.</p>
      <button type="button" onClick={this.props.onReload}>Reload E-signatures</button>
    </section>
  }
}

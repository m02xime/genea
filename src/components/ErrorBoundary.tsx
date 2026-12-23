import { Component, type ReactNode } from 'react'

interface Props {
  /** change quand l'utilisateur va ailleurs : l'erreur est alors oubliée */
  resetKey?: string
  children: ReactNode
}

/** Une erreur d'affichage ne laisse plus une page blanche : message, et moyen de continuer. */
export class ErrorBoundary extends Component<Props, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: undefined })
  }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="empty" role="alert">
        <h2>Cette page n’a pas pu s’afficher</h2>
        <p>Votre arbre reste enregistré sur cet appareil.</p>
        <p className="small">
          <code>{this.state.error.message}</code>
        </p>
        <div className="empty-actions">
          <button className="btn primary" onClick={() => this.setState({ error: undefined })}>
            Réessayer
          </button>
          <button className="btn" onClick={() => window.location.reload()}>
            Recharger l’application
          </button>
          <a className="btn" href="#/accueil">
            Accueil
          </a>
        </div>
      </div>
    )
  }
}

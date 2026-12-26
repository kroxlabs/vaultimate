declare module '*.woff2' {
  const dataUrl: string;
  export default dataUrl;
}

declare module 'vaultimate:agent' {
  /** Le texte de la commande de l'agent, compilé au build. */
  const source: string;
  export default source;
}

declare module 'vaultimate:guard' {
  /** Le texte du script du verrou, compilé au build. */
  const source: string;
  export default source;
}

declare module 'vaultimate:connector' {
  /** Le texte du script du connecteur, compilé au build. */
  const source: string;
  export default source;
}

// First release uses the explicitly documented owner bootstrap, not npm publish in ordinary development.
if (process.env.METAONTIC_BOOTSTRAP_PUBLISH !== '1' && process.env.GITHUB_ACTIONS !== 'true') {
 console.error('Use a release tag with trusted publishing; first release requires explicit owner bootstrap.')
 process.exit(1)
}

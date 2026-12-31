export const CONFIG = {
  // Filled in by the build.
  version: "%%VERSION%%",
  appleHost: "appstoreconnect.apple.com",
  upstreamOwner: "Artificial-Pancreas",
  repo: "iAPS",
  workspace: "FreeAPS.xcworkspace",
  scheme: "FreeAPSWorkspace",
  scriptPath: "ci_scripts/ci_post_clone.sh",
  workflowName: "iAPS TestFlight",
  // Part of how the tool recognises its own workflow. Changing it orphans existing ones.
  workflowDescription: "Made by the iAPS Xcode Cloud setup tool. Do not rename.",
  // Sent once, when the Xcode Cloud product is created: the iAPS app target's minimum iOS version.
  deploymentTarget: "17.6",
  carrierOrder: ["dev", "alpha", "main"],
  maxCarrierLookups: 15
};

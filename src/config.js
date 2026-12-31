export const CONFIG = {
  appleHost: "appstoreconnect.apple.com",
  upstreamOwner: "Artificial-Pancreas",
  repo: "iAPS",
  workspace: "FreeAPS.xcworkspace",
  scheme: "FreeAPSWorkspace",
  scriptPath: "ci_scripts/ci_post_clone.sh",
  workflowName: "iAPS TestFlight",
  // Part of how the tool recognises its own workflow. Changing it orphans existing ones.
  workflowDescription: "Made by the iAPS Xcode Cloud setup tool. Do not rename.",
  // Sent once, when the Xcode Cloud product is created. Assumed, see README.
  deploymentTarget: "17.0",
  carrierOrder: ["dev", "alpha", "main"],
  maxCarrierLookups: 15
};

const checkButton = document.querySelector<HTMLButtonElement>("#check")!;
const setupStatus = document.querySelector("#status")!;
const installCommand = document.querySelector("#install")!;

installCommand.textContent = "scripts/install-local.sh " + chrome.runtime.id;
checkButton.addEventListener("click", async () => {
  checkButton.disabled = true;
  setupStatus.textContent = "Checking the macOS helper…";
  try {
    const status: unknown = await chrome.runtime.sendMessage("check-setup");
    switch (status) {
      case "ready":
        setupStatus.textContent = "The macOS helper responded for this extension. Choose a recipient in the AirDrop picker when you share.";
        break;
      case "no-tabs":
        setupStatus.textContent = "Update the helper using the steps below to share selected tabs.";
        break;
      case "no-png":
        setupStatus.textContent = "The helper supports selections with source. Update it using the steps below to share PNG images and selected tabs.";
        break;
      case "legacy":
        setupStatus.textContent = "The helper connected but did not confirm support for AirDrop Selection with Source. Update it using the steps below.";
        break;
      case "busy":
        setupStatus.textContent = "An AirDrop request is already running. Close the picker or wait for the request to finish, then check again.";
        break;
      case "timeout":
        setupStatus.textContent = "The macOS helper did not respond in time. Check the installation shown below, then try again.";
        break;
      default:
        throw new Error("Helper connection failed");
    }
  } catch {
    setupStatus.textContent = "This browser could not reach the macOS helper. Use the installation instructions below for this extension ID, then try again.";
  } finally {
    checkButton.disabled = false;
  }
});

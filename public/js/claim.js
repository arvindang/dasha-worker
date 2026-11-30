// The token is after the # so it only leaves this page when the button is pressed.
const form = document.getElementById("claim");
const token = location.hash.slice(1);
if (token) {
  form.elements.token.value = token;
  form.hidden = false;
  history.replaceState(null, "", "/claim"); // keep it out of the address bar and history
} else {
  document.getElementById("claim-missing").hidden = false;
}
addEventListener("hashchange", () => location.reload());

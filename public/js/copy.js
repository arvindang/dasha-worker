// Copy buttons: <div data-copy><input readonly><button></button></div>
document.addEventListener("click", async (e) => {
  const button = e.target.closest?.("[data-copy] button");
  if (!button) return;
  const input = button.parentElement.querySelector("input");
  try {
    await navigator.clipboard.writeText(input.value);
  } catch {
    input.select();
    document.execCommand("copy");
  }
  const label = button.textContent;
  button.textContent = "Copied";
  setTimeout(() => { button.textContent = label; }, 2000);
});

export default function HourBillingDateConfirmation({ onCancel, onConfirm }) {
  return (
    <div className="resource-form">
      <p>Está prestes a alterar o método de cálculo ou a sua data de aplicação. Esta alteração poderá afetar os valores de eventos já existentes abrangidos por esta configuração.</p>
      <p>Tem a certeza de que pretende continuar?</p>
      <footer className="form-actions form-actions--save-cancel">
        <button className="secondary-button" type="button" onClick={onCancel} autoFocus>Cancelar</button>
        <button className="command-button" type="button" onClick={onConfirm}>Confirmar</button>
      </footer>
    </div>
  );
}

"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { Logo } from "@/components/brand/logo";
import { checkArgPhone, toE164Plus } from "@/lib/phone";

const TIPO_OPTIONS = [
  { value: "gastronomia", label: "Gastronomía (rotisería, pizzas, comida casera)" },
  { value: "comercio", label: "Comercio del barrio (almacén, farmacia, dietética, perfumería, kiosco, pet shop, veterinaria)" },
  { value: "servicio", label: "Servicio u oficio (electricista, plomero, jardinería)" },
  { value: "moda", label: "Ropa y accesorios (indumentaria, calzado, bijouterie)" },
  { value: "estetica", label: "Peluquería y estética (peluquería, barbería, uñas, pestañas, cejas, masajes)" },
  { value: "taller", label: "Talleres y reparaciones (bicicleterías, servicio técnico de celulares y electrodomésticos, gomerías, reparación de calzado)" },
  { value: "salud", label: "Salud y bienestar (gimnasio, pilates, yoga, nutrición, psicología, kinesiología, terapias holísticas)" },
  { value: "otro", label: "Otro" },
] as const;

export default function RegisterPage() {
  const router = useRouter();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [storeName, setStoreName] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [tipo, setTipo] = useState("gastronomia");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [phoneMsg, setPhoneMsg] = useState("");
  const [phoneOk, setPhoneOk] = useState(false);
  /** Consentimiento informado: aviso de privacidad + términos (Ley 25.326, art. 6). */
  const [accepted, setAccepted] = useState(false);

  function updatePhone(raw: string) {
    setWhatsapp(raw);
    if (!raw) {
      setPhoneMsg("");
      setPhoneOk(false);
      return;
    }
    const res = checkArgPhone(raw);
    if (res.ok) {
      setPhoneMsg(`Se usará ${res.formatted}`);
      setPhoneOk(true);
    } else if (res.invalid) {
      setPhoneMsg(res.message);
      setPhoneOk(false);
    } else {
      setPhoneMsg("");
      setPhoneOk(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setMessage("");

    if (password !== confirm) {
      setMessage("Las contraseñas no coinciden");
      setLoading(false);
      return;
    }

    if (!accepted) {
      setMessage("Tenés que aceptar los Términos y Condiciones y la Política de Privacidad para crear tu comercio.");
      setLoading(false);
      return;
    }

    const e164 = toE164Plus(whatsapp);
    if (!e164) {
      setMessage("Ingresá un WhatsApp válido (celular)");
      setLoading(false);
      return;
    }

    const res = await fetch("/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password,
        firstName,
        lastName,
        storeName,
        whatsapp: e164,
        tipo,
      }),
    });

    const data = await res.json();

    if (data.error) {
      setMessage(data.error);
    } else {
      setMessage("Cuenta creada. Revisá tu email para confirmar el registro.");
      setTimeout(() => router.push("/login"), 3000);
    }

    setLoading(false);
  }

  return (
    <main className="container mx-auto px-4 py-20 max-w-md">
      <div className="flex flex-col items-center mb-8">
        <Logo markClassName="h-14 w-14 text-primary" />
        <h1 className="font-display text-4xl font-semibold mt-4">Creá tu comercio gratis</h1>
        <p className="text-muted-foreground mt-2">
          Registrate y armá tu vidriera en Portal 659 en minutos
        </p>
        <p className="text-sm text-muted-foreground mt-2">
          ¿Dudas? Mirá las{" "}
          <Link
            href={
              tipo === "gastronomia"
                ? "/manuales/gastronomia"
                : tipo === "comercio"
                  ? "/manuales/comercio"
                  : "/manuales"
            }
            className="text-primary underline"
          >
            guías paso a paso
          </Link>
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <Label htmlFor="firstName">Nombre</Label>
            <Input
              id="firstName"
              type="text"
              placeholder="Tu nombre"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="lastName">Apellido</Label>
            <Input
              id="lastName"
              type="text"
              placeholder="Tu apellido"
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              required
            />
          </div>
        </div>
        <div>
          <Label htmlFor="storeName">Nombre del local comercial</Label>
          <Input
            id="storeName"
            type="text"
            placeholder="Ej: Pizzería Don Pepe"
            value={storeName}
            onChange={(e) => setStoreName(e.target.value)}
            required
          />
        </div>
        <div>
          <Label htmlFor="whatsapp">WhatsApp</Label>
          <Input
            id="whatsapp"
            type="tel"
            placeholder="11 5555 1234"
            value={whatsapp}
            onChange={(e) => updatePhone(e.target.value)}
            className={
              whatsapp && phoneOk === false && whatsapp.length >= 10
                ? "border-red-300"
                : phoneOk
                  ? "border-green-400"
                  : ""
            }
            required
          />
          {phoneMsg && (
            <p className={`text-xs mt-1 ${phoneOk ? "text-green-600" : "text-red-500"}`}>{phoneMsg}</p>
          )}
        </div>
        <div>
          <Label htmlFor="email">Correo electrónico</Label>
          <Input
            id="email"
            type="email"
            placeholder="tu@email.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <div>
          <Label htmlFor="password">Contraseña</Label>
          <PasswordInput
            id="password"
            placeholder="Mínimo 6 caracteres"
            value={password}
            onChange={setPassword}
            required
            minLength={6}
            autoComplete="new-password"
          />
        </div>
        <div>
          <Label htmlFor="confirm">Repetí tu contraseña</Label>
          <PasswordInput
            id="confirm"
            placeholder="Repetí tu contraseña"
            value={confirm}
            onChange={setConfirm}
            required
            minLength={6}
            autoComplete="new-password"
          />
        </div>
        <div>
          <Label htmlFor="tipo">¿Qué tipo de emprendimiento tenés?</Label>
          <select
            id="tipo"
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={tipo}
            onChange={(e) => setTipo(e.target.value)}
          >
            {TIPO_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {message && (
          <p
            className={`text-sm ${
              message.includes("Revisá") || message.includes("creada")
                ? "text-green-600"
                : "text-red-600"
            }`}
          >
            {message}
          </p>
        )}

        <label className="flex items-start gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4"
            checked={accepted}
            onChange={(e) => setAccepted(e.target.checked)}
            required
          />
          <span>
            Tengo 18 años o más, soy titular o representante del comercio y acepto los{" "}
            <Link href="/terminos" className="text-primary hover:underline">Términos y Condiciones</Link> y la{" "}
            <Link href="/privacidad" className="text-primary hover:underline">Política de Privacidad</Link>, y
            declaro que los datos y precios que publique son reales.
          </span>
        </label>

        <Button type="submit" className="w-full" disabled={loading || !accepted}>
          {loading ? "Creando tu comercio..." : "Crear mi comercio gratis"}
        </Button>
      </form>

      <p className="text-center text-sm text-muted-foreground mt-4">
        ¿Ya tenés cuenta?{" "}
        <Link
          href="/login"
          className="text-primary underline hover:no-underline"
        >
          Iniciar sesión
        </Link>
      </p>
    </main>
  );
}

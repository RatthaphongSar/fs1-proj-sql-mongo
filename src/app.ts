import { CartItem, Product, UserSession } from "./types/models.js";

const USER_STORAGE_KEY = "all_online_shop_user";
const LEGACY_CART_KEY = "all_online_shop_cart";
const GUEST_CART_KEY = "all_online_shop_cart_guest";
const PENDING_CHECKOUT_KEY = "all_mall_pending_checkout";

// ล้างคีย์ตะกร้ารวมแบบเก่าทิ้งอัตโนมัติ เพื่อป้องกันข้อมูลตะกร้าข้ามบัญชี
try {
    localStorage.removeItem(LEGACY_CART_KEY);
} catch {
    // ignore storage errors
}

function getUserCartStorageKey(username?: string | null): string {
    const clean = username ? username.trim().toLowerCase() : "";
    return clean ? `all_online_shop_cart_user_${clean}` : GUEST_CART_KEY;
}

function syncCartToMongo(username: string, items: CartItem[]): void {
    const clean = username.trim();
    if (!clean) return;
    fetch(`/api/users/${encodeURIComponent(clean)}/cart`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items })
    }).catch(() => {
        // background sync best-effort
    });
}

export async function refreshCartFromServer(): Promise<CartItem[]> {
    const user = getCurrentUser();
    if (!user || !user.username) return getCart();
    try {
        const res = await fetch(`/api/users/${encodeURIComponent(user.username)}/cart`);
        if (res.ok) {
            const remoteItems = (await res.json()) as CartItem[];
            if (Array.isArray(remoteItems)) {
                const key = getUserCartStorageKey(user.username);
                localStorage.setItem(key, JSON.stringify(remoteItems));
                renderNavbarState();
                return remoteItems;
            }
        }
    } catch {
        // fallback to local user cart
    }
    return getCart();
}

export function getCurrentUser(): UserSession | null {
    const raw = localStorage.getItem(USER_STORAGE_KEY);
    if (!raw) return null;
    try {
        return JSON.parse(raw) as UserSession;
    } catch {
        return null;
    }
}

export function setCurrentUser(user: UserSession | null): void {
    // ล้างข้อมูลที่อยู่รอชำระเงินชั่วคราวทุกครั้งที่สลับบัญชีหรือออกจากระบบ
    try {
        sessionStorage.removeItem(PENDING_CHECKOUT_KEY);
        localStorage.removeItem(LEGACY_CART_KEY);
    } catch {
        // ignore
    }

    if (!user) {
        localStorage.removeItem(USER_STORAGE_KEY);
        localStorage.removeItem(GUEST_CART_KEY);
    } else {
        const userCartKey = getUserCartStorageKey(user.username);
        // หากเซิร์ฟเวอร์ส่งตะกร้าของบัญชีนี้มาด้วย (สมัครใหม่จะได้ [] ว่างเสมอ) ให้ซิงค์ลงคีย์ของบัญชีนี้ทันที
        if (Array.isArray(user.cart)) {
            localStorage.setItem(userCartKey, JSON.stringify(user.cart));
        }
        const sessionCopy: UserSession = {
            user_id: user.user_id,
            username: user.username,
            email: user.email,
            display_name: user.display_name,
            phone: user.phone,
            role: user.role,
            created_at: user.created_at
        };
        localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(sessionCopy));
        // ล้างตะกร้า Guest เพื่อไม่ให้ปะปนเวลาออกจากระบบครั้งถัดไป
        localStorage.removeItem(GUEST_CART_KEY);
    }
    renderNavbarState();
}

export function getCart(): CartItem[] {
    const user = getCurrentUser();
    const key = getUserCartStorageKey(user?.username);
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? (parsed as CartItem[]) : [];
    } catch {
        return [];
    }
}

export function saveCart(items: CartItem[]): void {
    const user = getCurrentUser();
    const key = getUserCartStorageKey(user?.username);
    localStorage.setItem(key, JSON.stringify(items));
    if (user && user.username) {
        syncCartToMongo(user.username, items);
    }
    renderNavbarState();
}

export function addToCart(product: Product, qty: number = 1): void {
    if (product.stock <= 0) {
        showToast("สินค้านี้หมดสต็อกชั่วคราว", true);
        return;
    }
    const cart = getCart();
    const existing = cart.find((c) => c.product_id === product.product_id);
    if (existing) {
        const nextQty = existing.quantity + qty;
        if (nextQty > product.stock) {
            showToast(`เพิ่มได้สูงสุดตามจำนวนสินค้าคงเหลือ (${product.stock} ชิ้น)`, true);
            existing.quantity = product.stock;
        } else {
            existing.quantity = nextQty;
            showToast(`เพิ่ม "${product.name}" ลงตะกร้าแล้ว (${existing.quantity} ชิ้น)`);
        }
    } else {
        cart.push({
            product_id: product.product_id,
            name: product.name,
            price: product.price,
            quantity: Math.min(qty, product.stock),
            stock: product.stock,
            image_url: product.image_url,
            category: product.category
        });
        showToast(`เพิ่ม "${product.name}" ลงตะกร้าสินค้าเรียบร้อยแล้ว`);
    }
    saveCart(cart);
}

export function getCartTotalCount(): number {
    return getCart().reduce((sum, item) => sum + item.quantity, 0);
}

export function formatCurrency(amount: number): string {
    return amount.toLocaleString("th-TH", {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2
    });
}

export function showToast(message: string, isError: boolean = false): void {
    let container = document.getElementById("toast-container");
    if (!container) {
        container = document.createElement("div");
        container.id = "toast-container";
        container.className = "toast-container";
        document.body.appendChild(container);
    }

    const toast = document.createElement("div");
    toast.className = `toast ${isError ? "error" : ""}`;
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
        toast.remove();
    }, 3200);
}

export function renderNavbarState(): void {
    const badgeEl = document.getElementById("nav-cart-badge");
    const count = getCartTotalCount();
    if (badgeEl) {
        badgeEl.textContent = String(count);
    }

    const user = getCurrentUser();
    const authArea = document.getElementById("nav-auth-area");
    if (authArea) {
        if (!user) {
            authArea.innerHTML = `
                <a href="/pages/login.html" class="nav-btn primary">เข้าสู่ระบบ</a>
            `;
        } else {
            const adminLink =
                user.role === "admin"
                    ? `<a href="/pages/admin.html" class="nav-btn primary">จัดการระบบ</a>`
                    : "";
            authArea.innerHTML = `
                <div class="user-pill">
                    <span class="user-pill-name">${user.display_name}</span>
                    <span class="role-badge">${user.role}</span>
                </div>
                ${adminLink}
                <button id="btn-logout" class="nav-btn" type="button">ออก</button>
            `;
            const logoutBtn = document.getElementById("btn-logout");
            if (logoutBtn) {
                logoutBtn.addEventListener("click", () => {
                    setCurrentUser(null);
                    showToast("ออกจากระบบเรียบร้อยแล้ว");
                    const p = window.location.pathname;
                    if (p.includes("admin.html") || p.includes("payment.html")) {
                        window.location.href = "/pages/login.html";
                    } else if (p.includes("cart.html")) {
                        setTimeout(() => window.location.reload(), 250);
                    }
                });
            }
        }
    }

    renderMobileBottomTabBar(user, count);
}

function renderMobileBottomTabBar(user: UserSession | null, cartCount: number): void {
    let bottomBar = document.getElementById("mobile-bottom-nav");
    if (!bottomBar) {
        bottomBar = document.createElement("nav");
        bottomBar.id = "mobile-bottom-nav";
        bottomBar.className = "mobile-bottom-nav";
        document.body.appendChild(bottomBar);
    }

    const path = window.location.pathname;
    const isHome = path === "/" || path.endsWith("index.html");
    const isCart = path.includes("cart.html") || path.includes("payment.html");
    const isAdmin = path.includes("admin.html");
    const isLogin = path.includes("login.html");

    const accountHref = user ? (user.role === "admin" ? "/pages/admin.html" : "/pages/cart.html") : "/pages/login.html";
    const accountLabel = user ? (user.role === "admin" ? "แอดมิน" : "บัญชีฉัน") : "เข้าสู่ระบบ";

    bottomBar.innerHTML = `
        <a href="/" class="mob-tab-item ${isHome ? "active" : ""}">
            <svg viewBox="0 0 24 24"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
            <span>หน้าแรก</span>
        </a>
        <a href="/#visual-category-grid" class="mob-tab-item">
            <svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>
            <span>หมวดหมู่</span>
        </a>
        <a href="/pages/cart.html" class="mob-tab-item ${isCart ? "active" : ""}">
            <div class="mob-tab-icon-wrap">
                <svg viewBox="0 0 24 24"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
                ${cartCount > 0 ? `<span class="mob-cart-pip">${cartCount}</span>` : ""}
            </div>
            <span>ตะกร้า</span>
        </a>
        <a href="${accountHref}" class="mob-tab-item ${isAdmin || isLogin ? "active" : ""}">
            <svg viewBox="0 0 24 24"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
            <span>${accountLabel}</span>
        </a>
    `;
}

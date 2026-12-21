# Orders with a deposit

A customer orders a product and pays part of the price now (the **deposit**). They pay the rest (the **balance**) when they collect it. The receipt for this is the **COCOCE deposit slip**.

Orders can be taken in two places:

- **Staff** take them in the dashboard, on the **Orders** page.
- **Customers** place them on the online store, on the **Order & deposit** page.

Every order gets a number: **DS-00001**, **DS-00002**, and so on.

---

## 1. Work done, by date

| Date | Commit | What was added or changed |
|---|---|---|
| 7 Dec 2026 | `72e8768` | The feature itself: the Orders page, the deposit slip, ordering on the store with a picture, payments and refunds, statuses, the dashboard panel, the cash book link and editable slip terms |
| 7 Dec 2026 | `bd7fc36` | A product can be picked from stock **or typed in** when it is not in stock, with optional details (specs, model, reference) |
| 8 Dec 2026 | `d51fffe`, `41b2623` | Phone and computer **notifications** for staff, **"Your order is ready"** notice to the customer, due-date reminders, analytics event for store orders |
| 8 Dec 2026 | `9a7f0d7` | **Works on every screen size**: Orders list, deposit slip page and dashboard panel fixed for phones and tablets |
| 8 Dec 2026 | — | Test orders DS-00001 to DS-00003 (Kevin Kagambage) deleted from the laptop and the cloud database |

---

## 2. How it works

### 2.1 Staff take an order (dashboard → Orders)

1. Click **New order (deposit)**. It is in the Orders page, and also in the dashboard's quick actions.
2. Enter the client's name, phone and email (optional).
3. Choose the product:
   - **From stock:** if you leave the price empty, the order uses the stock price × quantity.
   - **Typed in:** for a product the shop doesn't have yet. Add details such as specs, model or reference.
4. Enter the quantity, the total price, the **balance due date** and a note.
5. Add a picture if useful, for example the product the client wants. JPG, PNG or WEBP, up to about 1 MB.
6. Record the **deposit** and how it was paid (cash, MoMo, bank…).
7. Print the **deposit slip** and give it to the client.

### 2.2 Customers order on the store

- **Where to start:** the **Order & deposit** button in the store's header, the link on each product page, or the page `/order-deposit`.
- **What they enter:** their name and phone, the product (from the store, or typed in), the quantity, how much deposit they sent and how (with a reference), and a picture such as a screenshot of their payment.
- **What happens next:** the order arrives as **Pending**. Staff check that the money really came in, then record it as a payment, which moves the order to **Open**.
- **Their slip:** the customer gets a private link to it (`/deposit/DS-00001?t=…`). If they have an account, the order also shows under **My account**.
- **Price of a typed-in product:** it starts at 0, and staff set the price.
- **Abuse protection:** at most 6 orders per hour from the same internet connection.

### 2.3 Order statuses

| Status | Meaning |
|---|---|
| **Pending** | Placed on the store, money not checked yet |
| **Open** | Deposit received, the shop is getting the product |
| **Ready** | Product is at the shop. The customer is told automatically (see 2.6) |
| **Collected** | Client took the product. The app makes the sale, takes the product out of stock and, if part of the price is still unpaid, records it as a credit. Do not ring it up again in Sales |
| **Cancelled** | Order stopped |

The Orders list shows **Pending** orders first, so nobody forgets to check them.

### 2.4 Payments and refunds

- Record as many payments as needed: the deposit, part payments, then the balance.
- Money given back is recorded as a **refund**.
- The slip always shows **total, paid and balance**.
- Recording the first payment on a **Pending** store order moves it to **Open** automatically.
- A wrong payment can be deleted (admin or accountant).

### 2.5 The deposit slip

It is laid out like the owner's COCOCE template:

- the COCOCE header and logo, the client's details, and a product table;
- the **terms**, the **financial summary** (total, deposit, balance), the director's name with the stamp, and the red contact footer.

**Terms:** you can edit them in **Settings → Deposit slip terms**, one per line, written as "Label: details". `{balance}` and `{due}` are replaced with that order's balance and due date. Default terms:

- Agreement: Both parties must follow this agreement.
- Specifications: The product must match the agreed specifications.
- Release: The product remains with COCOCE until full payment.
- Balance: {balance}, payable by {due}.
- Inspection: The client should inspect and test the product upon collection.
- Warranty & refunds: Terms must be agreed upon in writing.
- Validity: Until {due}.

**Company details:** the slip uses the COCOCE company details. You can edit them in **Proforma → COCOCE LTD → Company details**.

### 2.6 Notifications

**Staff (phone or computer notifications):**
- **Who gets them:** the admin gets every one. Staff only get them if they have the **Orders with deposit** permission.
- **New orders:** each new order (from the store or the dashboard), payment, refund, change or deletion sends one.
- **Due reminders (morning):** orders whose balance is due today or tomorrow, or is overdue.
- **Day summary (evening):** includes how many orders with a deposit came in that day.
- **Opening the record:** tapping a notification opens that exact order in the Orders page.
- **Turning kinds off:** each person can switch off a kind under **Notification settings**, for example *Orders with deposit* or *Order due-date reminders*.

**The customer:**
- **When:** an order is changed to **Ready**.
- **What they get:** *"Your order is ready"* in their store account, plus an email with the slip link (only when email sending is set up).
- **The message** includes the balance still to pay.

### 2.7 Dashboard panel: "Orders & deposits"

It shows:
- how many orders are **pending**, **open** and **ready**;
- the **money held** (deposits received) and the **balance still to collect**;
- how many orders are **overdue**;
- the 5 latest orders, with their pictures.

### 2.8 Cash book

- **Payments:** every deposit and balance payment counts as money **in**, in the account of its payment method (Cash, MoMo…).
- **Refunds:** every refund counts as money **out**.

### 2.9 Analytics (Firebase)

An order placed on the store records a `deposit_order` event in Google Analytics.

---

## 3. Who can do what

| Permission (Staff page) | Can do |
|---|---|
| **Orders with deposit: view** | See orders and slips |
| **Orders with deposit: edit** | Create and change orders, record payments and refunds, change the status |
| **Admin or accountant** | Delete orders and payments (sellers and technicians cannot delete) |

---

## 4. Technical reference (for developers)

**Files**

| File | Role |
|---|---|
| `deposits.js` | All server rules and routes, slip numbers, terms, the dashboard summary |
| `client/src/pages/Deposits.jsx` | Dashboard **Orders** page: list, form, payments, status, slip |
| `client/src/pages/StoreDeposit.jsx` | Store **Order & deposit** page and the customer's slip page |
| `client/src/components/CococeDocs.jsx` | The printed deposit slip (shared COCOCE frame) |
| `client/src/pages/Dashboard.jsx` | The "Orders & deposits" panel |
| `cashbook.js` | Deposits and refunds in the cash book |
| `customers.js` | `notifyDepositCustomer`: store notice and email to the customer |
| `push.js` | Staff notifications: kinds `deposits` and `reminders`, morning reminders, evening summary |
| `db.js` | Tables `deposit_orders` and `deposit_payments` |

**Routes**

| Method and path | Who | What |
|---|---|---|
| `POST /api/store/deposits` | Public (rate-limited) | Customer places an order |
| `GET /api/store/deposits/:no?t=` | Link holder or owner | Customer's slip |
| `GET /api/store/deposits/:no/image?t=` | Link holder or owner | The order's picture |
| `GET /api/shop/deposits` | Signed-in customer | Their own orders |
| `GET /api/deposits` | `deposits:view` | List (search by number, name, phone, product; filter by status) |
| `GET /api/deposits/:id` | `deposits:view` | One order with its payments |
| `POST /api/deposits` | `deposits:edit` | New order (staff) |
| `PUT /api/deposits/:id` | `deposits:edit` | Change an order or its status (Ready notifies the customer) |
| `POST /api/deposits/:id/payments` | `deposits:edit` | Payment, or refund with `kind: 'refund'` |
| `DELETE /api/deposits/:id/payments/:pid` | Admin or accountant | Delete a payment |
| `DELETE /api/deposits/:id` | Admin or accountant | Delete an order and its payments |

**Notes**

- **Picture and token:** the picture and the slip's secret token are never sent in lists. Pictures load through their own route.
- **Link check:** the customer's link is checked with a constant-time comparison.
- **Statuses** are `pending`, `open`, `ready`, `collected` and `cancelled`.
- **Numbers** come from the row id, as `DS-` followed by 5 digits.

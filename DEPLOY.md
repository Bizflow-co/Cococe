# Putting Max Computer online (Oracle Cloud Always Free)

You'll end up with the app at an address like **https://maxcomputer.duckdns.org**, running all the time on a free Oracle server, with daily backups.

Allow about 30–45 minutes the first time. After that, an update takes one command.

---

## Step 1: Create your Oracle Cloud account

1. Go to **https://signup.cloud.oracle.com** and sign up.
2. You'll need an email address, a phone number and a debit or credit card. The card is only used to check that you're a real person. Always Free resources are not charged.
3. **Home region:** pick the one closest to you, for example *South Africa (Johannesburg)* or *UAE (Dubai)*. **You can't change this later.**
4. Wait for the "account ready" email, then sign in.

## Step 2: Create the server

1. In the Oracle console, open the menu (☰), then **Compute → Instances → Create instance**.
2. **Name:** `maxcomputer`
3. **Image and shape → Edit:**
   - **Image:** click *Change image*, choose **Canonical Ubuntu**, version **24.04**.
   - **Shape:** click *Change shape* and choose **Ampere → VM.Standard.A1.Flex** with **1 OCPU** and **6 GB memory**. It is marked *Always Free-eligible*.
     - If you get **"Out of capacity"**, choose **Specialty and previous generation → VM.Standard.E2.1.Micro** instead. It's also Always Free and is enough for this app.
4. **Networking:** keep *Create new virtual cloud network* and *Create new public subnet*. Make sure **Assign a public IPv4 address** is ticked.
5. **Add SSH keys:** choose **Generate a key pair for me**, then click **Download private key**.
   - Save it somewhere safe, for example `C:\Users\SMART HUB\.ssh\maxcomputer.key`.
   - **Don't lose this file.** It's the only way into your server.
6. Click **Create**. When the status turns green (**Running**), copy the **Public IP address**, for example `141.147.10.20`.

## Step 3: Allow web traffic in Oracle's network firewall

1. On the instance page, click the **Subnet** link, then the **Default Security List**.
2. Click **Add Ingress Rules** and add:
   - Source CIDR `0.0.0.0/0`, IP Protocol **TCP**, Destination port **80**
3. Add a second rule the same way with Destination port **443**.

The setup script opens the server's own firewall for you.

## Step 4: Get a free web address (DuckDNS)

1. Go to **https://www.duckdns.org** and sign in, for example with Google.
2. Type a name, for example `maxcomputer`, and click **add domain**.
3. In the **current ip** box, paste your server's **Public IP** and click **update ip**.

Your address is now `maxcomputer.duckdns.org`.

> If you'd rather use your own domain, such as `shop.chatcash.net`, add an **A record** pointing to the server's public IP in your domain's DNS settings, and use that name below instead.

## Step 5: Put the app on the server (one command)

In VS Code, open a terminal (**Terminal → New Terminal**) in the project folder and run the command below. **Replace the IP, the key path and the domain** with yours:

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\deploy.ps1 -Server ubuntu@141.147.10.20 -Key "C:\Users\SMART HUB\.ssh\maxcomputer.key" -Domain maxcomputer.duckdns.org -Setup -UploadEnv
```

- If you're asked *"Are you sure you want to continue connecting?"*, type `yes`.
- The first run takes about 5–10 minutes. It installs everything, gets the HTTPS certificate and starts the app.
- `-UploadEnv` copies your email settings from `.env` to the server.

When it says **Done!**, open **https://maxcomputer.duckdns.org**. You'll see the screen for creating the **owner (admin) account**, because the server starts with a fresh, empty database.

### Optional: move the data you already entered on this PC

Only do this **before** you start using the online version, because it replaces the server's data. Again, replace the IP and key path:

```powershell
scp -i "C:\Users\SMART HUB\.ssh\maxcomputer.key" data\maxcomputer.db ubuntu@141.147.10.20:/tmp/kn.db
ssh -i "C:\Users\SMART HUB\.ssh\maxcomputer.key" ubuntu@141.147.10.20 "sudo systemctl stop maxcomputer && sudo install -o maxcomputer -g maxcomputer -m 640 /tmp/kn.db /var/lib/maxcomputer/data/maxcomputer.db && rm /tmp/kn.db && sudo systemctl start maxcomputer"
```

---

## Updating the app later

After any change, run the same command **without** `-Setup`, `-Domain` and `-UploadEnv`:

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\deploy.ps1 -Server ubuntu@141.147.10.20 -Key "C:\Users\SMART HUB\.ssh\maxcomputer.key"
```

Your data is never touched by updates. If a new version fails to start, the script puts the previous version back automatically.

If you change `.env`, for example to add the Gmail App password, add `-UploadEnv` to that command.

## Backups

- **Automatic:** every night at 02:15, server time, kept for 30 days, in `/var/lib/maxcomputer/backups/`.
- **Download your own copy:** in the app, go to **Settings → Backup → Download backup**. Do this regularly, for example weekly, and keep it on Google Drive or a USB stick. The automatic backups are on the same server, so they don't protect you if the server itself is lost.

## Useful commands

```powershell
# See the app's live log (Ctrl+C to stop)
ssh -i "C:\Users\SMART HUB\.ssh\maxcomputer.key" ubuntu@141.147.10.20 "sudo journalctl -u maxcomputer -f"

# Restart the app
ssh -i "C:\Users\SMART HUB\.ssh\maxcomputer.key" ubuntu@141.147.10.20 "sudo systemctl restart maxcomputer"
```

## Good to know

- **Idle servers:** Oracle may reclaim Always Free servers it considers idle. Upgrading the account to **Pay As You Go** (Billing → Upgrade) stops this. You still pay nothing as long as you stay within the Always Free limits. Check Oracle's current terms.
- **If the web address doesn't open:**
  1. Check the two firewall rules from Step 3.
  2. Check that DuckDNS shows the right IP.
  3. Wait a few minutes. The HTTPS certificate is issued automatically on the first visit.
- **Email alerts** still need the Gmail **App password** in `.env`. Upload it with `-UploadEnv`.
